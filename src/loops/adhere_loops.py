# /// script
# requires-python = "==3.13.*"
# dependencies = ["baseten-loops==0.41.0", "jinja2==3.1.6"]
#
# [tool.uv]
# exclude-newer = "2026-12-20T00:00:00Z"
# ///
"""The Baseten Loops side of `adhere loops`: every Baseten call adhere makes.

adhere writes this file to its data directory and runs it with
`uv run --managed-python --script`: on a Python that uv manages, at the one
minor version pinned above with the SDK and its date limit, so that neither the
Python on PATH nor a new release changes what runs. jinja2 renders the
tokenizer's chat template, and the SDK does not install it.

It reads one job as JSON on stdin and writes events on stdout, one JSON object
a line. `src/loops/protocol.ts` holds the schemas of both. The Baseten key is
read by the SDK from BASETEN_API_KEY and is never printed or passed on.

Exit codes: 0 after `result`; 1 after `error`; 130 when interrupted. A
`stopped` event follows in each case once every run and sampler is inactive.
"""

import json
import logging
import os
import signal
import subprocess
import sys
import traceback

# Events own stdout. Everything else that prints there, the SDK and native
# code included, goes to stderr instead.
EVENTS = os.fdopen(os.dup(1), "w")
os.dup2(2, 1)

# Three notices that report no problem, each turned off by its library's own
# switch, so that what reaches stderr is worth reading:
# - transformers advises at import that PyTorch is missing. Tokenizing needs none.
# - The SDK says how to get its lifecycle logs unless this logger has INFO on.
#   Nothing here handles INFO records, so turning it on prints nothing.
# - transformers' config loader warns that it has no class for the model's type,
#   which a tokenizer does not need. That loader's warnings go; its errors stay.
os.environ.setdefault("TRANSFORMERS_NO_ADVISORY_WARNINGS", "1")
logging.getLogger("baseten.loops.service_client").setLevel(logging.INFO)
logging.getLogger("transformers.configuration_utils").setLevel(logging.ERROR)

from baseten.loops import (  # noqa: E402
    AdamParams,
    Datum,
    ModelInput,
    SamplingParams,
    ServiceClient,
    TensorData,
)

# Seconds to wait for one sample, forward-backward pass or optimizer step.
TIMEOUT = 600.0

# Steps in a row that may train nothing, because every group scored its answers alike, before
# training ends. One such step can be chance, and the next one samples anew, so a single one
# must not end a run. Each still pays for its sampling, so a run whose answers the rules no
# longer tell apart must end soon. Three is the balance chosen between the two; it was not
# measured. The two messages that report this limit spell the number out.
IDLE_LIMIT = 3


class Refused(Exception):
    """A failure this script declares; its message is the whole `error` event."""


def emit(event):
    EVENTS.write(json.dumps(event) + "\n")
    EVENTS.flush()


def note(text):
    print(f"adhere loops: {text}", file=sys.stderr, flush=True)


def interrupted(*_):
    # uv forwards a signal its process group also received, so one interrupt
    # can arrive twice. The second must not cut the cleanup short.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    raise KeyboardInterrupt


def prices_of(service, model):
    """The workspace's serverless prices for the model, in USD per million tokens."""
    for entry in service.get_server_capabilities().supported_models:
        if entry.model_name != model:
            continue
        if not entry.enabled:
            details = entry.enablement_details
            # The SDK types the details as optional, also for a model that is not enabled.
            why = (
                f"{details.reason_detail or details.reason} {details.remediation}".strip()
                if details
                else "Baseten gave no reason."
            )
            raise Refused(f"{model} is not enabled for this Baseten workspace: {why}")
        if not entry.serverless:
            raise Refused(f"This Baseten workspace cannot use serverless Loops for {model}.")
        pricing = entry.serverless_pricing
        prices = {
            "prefill": pricing and pricing.cost_per_million_uncached_prefill_tokens,
            "sample": pricing and pricing.cost_per_million_sample_tokens,
            "train": pricing and pricing.cost_per_million_train_tokens,
        }
        if any(price is None for price in prices.values()):
            raise Refused(
                f"This Baseten workspace has no serverless price for {model}, "
                "so its spend cannot be limited."
            )
        return {name: float(price) for name, price in prices.items()}
    raise Refused(f"Baseten Loops does not support the model {model}.")


class Meter:
    """adhere's own count of what Baseten bills, from this script's token counts.

    Prefill is counted once per sample at the uncached price, the dearer
    reading of how it is billed.
    """

    def __init__(self, prices, limit):
        self.prices = prices
        self.limit = limit
        self.spent = 0.0

    def cost(self, prefill=0, sample=0, train=0):
        prices = self.prices
        return (
            prefill * prices["prefill"] + sample * prices["sample"] + train * prices["train"]
        ) / 1_000_000

    def allows(self, worst):
        """Whether work costing at most `worst` stays within the limit; says so when not."""
        if self.spent + worst <= self.limit:
            return True
        emit({"event": "limit", "spentUsd": self.spent, "nextUsd": worst, "maxUsd": self.limit})
        return False

    def add(self, **tokens):
        self.spent += self.cost(**tokens)


def prompt_ids(tokenizer, job, text):
    """The prompt as the chat model reads it: system and user turns, then the open answer."""
    return list(
        tokenizer.apply_chat_template(
            [{"role": "system", "content": job["system"]}, {"role": "user", "content": text}],
            add_generation_prompt=True,
            enable_thinking=False,
            tokenize=True,
            return_dict=False,
        )
    )


def scored(job, prompt, answer):
    """The answer's score from `adhere loops score`, or None when it was not scored."""
    done = subprocess.run(
        job["score"],
        input=json.dumps({"prompt": prompt, "answer": answer}).encode(),
        capture_output=True,
        cwd=job["cwd"],
        env={name: value for name, value in os.environ.items() if name != "BASETEN_API_KEY"},
    )
    if done.returncode != 0:
        why = done.stderr.decode(errors="replace").strip()[-500:]
        note(f"an answer was not scored (exit {done.returncode}): {why}")
        return None
    return json.loads(done.stdout)


def datum_of(ids, sequence, advantage):
    """One answer as the quickstart's `build_datum` lays it out for the `cispo` loss."""
    completion = list(sequence.tokens)
    start = len(ids) - 1
    length = start + len(completion)
    return Datum(
        model_input=ModelInput.from_ints(ids + completion[:-1]),
        loss_fn_inputs={
            "target_tokens": TensorData(
                data=[-100] * start + completion, dtype="int64", shape=[length]
            ),
            "logprobs": TensorData(
                data=[0.0] * start + list(sequence.logprobs), dtype="float32", shape=[length]
            ),
            "advantages": TensorData(
                data=[0.0] * start + [advantage] * len(completion),
                dtype="float32",
                shape=[length],
            ),
        },
    )


def steps(job, service, meter):
    """Trains step by step. After each step whose checkpoint is saved, yields the number of
    steps so far and the sampler of that checkpoint."""
    size, limit = job["groupSize"], job["maxTokens"]
    training = service.create_lora_training_client(
        base_model=job["model"],
        rank=job["rank"],
        max_seq_len=job["maxSeqLen"],
        scope="serverless",
        with_sampler=True,
        sampler_timeout=TIMEOUT,
        name="adhere",
    )
    emit(
        {
            "event": "run",
            "runId": training.run_id,
            "sessionId": service.session_id,
            "model": job["model"],
            "prices": meter.prices,
        }
    )
    tokenizer = training.get_tokenizer()
    fitting = []
    for prompt in job["prompts"]:
        ids = prompt_ids(tokenizer, job, prompt["text"])
        if len(ids) + limit > job["maxSeqLen"]:
            note(
                f"skipped prompt {prompt['id']}: its {len(ids)} tokens and an answer of "
                f"{limit} do not fit in {job['maxSeqLen']}"
            )
        else:
            fitting.append((prompt, ids))
    if not fitting:
        raise Refused(
            f"No prompt leaves room for an answer of {limit} tokens within {job['maxSeqLen']}."
        )

    sampler = training.save_weights_and_get_sampling_client("step-0")
    done = idle = 0
    # Twice the steps asked for at most: a step whose groups all score alike trains nothing.
    for attempt in range(2 * job["steps"]):
        if done == job["steps"]:
            break
        chosen = [
            fitting[(attempt * job["batch"] + offset) % len(fitting)]
            for offset in range(job["batch"])
        ]
        # The whole step is reserved before any of it is sampled, training included.
        worst = sum(
            meter.cost(
                prefill=size * len(ids), sample=size * limit, train=size * (len(ids) + limit)
            )
            for _, ids in chosen
        )
        if not meter.allows(worst):
            if done == 0:
                raise Refused(
                    f"The spend limit of ${meter.limit:g} is below the worst case of one "
                    f"training step, ${worst:.4f}."
                )
            break
        datums, scores, usable, trained = [], [], 0, 0
        for prompt, ids in chosen:
            response = sampler.sample(
                ModelInput.from_ints(ids),
                num_samples=size,
                sampling_params=SamplingParams(max_tokens=limit),
            )
            meter.add(
                prefill=size * len(ids),
                sample=sum(len(sequence.tokens) for sequence in response.sequences),
            )
            group = []
            for sequence in response.sequences:
                if len(sequence.tokens) == 0:
                    continue
                answer = tokenizer.decode(sequence.tokens, skip_special_tokens=True)
                score = scored(job, prompt["text"], answer)
                if score is not None:
                    group.append((sequence, score))
            rewards = [score["reward"] for _, score in group]
            scores += [score for _, score in group]
            # Advantages are relative to the group, so answers that score alike teach nothing.
            if len(set(rewards)) < 2:
                continue
            usable += 1
            mean = sum(rewards) / len(rewards)
            for sequence, score in group:
                datums.append(datum_of(ids, sequence, score["reward"] - mean))
                trained += len(ids) - 1 + len(sequence.tokens)
        if not scores:
            raise Refused("No answer of a step could be scored. The reasons are above.")
        if not datums:
            idle += 1
            if idle == IDLE_LIMIT:
                if done == 0:
                    raise Refused(
                        "Three steps in a row gave every answer of a group the same reward, so "
                        "there was nothing to train on: the rules do not tell these answers apart."
                    )
                # This is also how a run that worked ends, so what it trained is kept.
                note(
                    f"training ended after {done} of {job['steps']} steps: three steps in a row "
                    "gave every answer of a group the same reward, so nothing was left to train on"
                )
                break
            note("every group scored its answers alike; sampling again")
            continue
        idle = 0
        # Neither call is ever repeated: a failed one may still have been applied.
        training.forward_backward(datums, loss_fn="cispo").result(timeout=TIMEOUT)
        metrics = (
            training.optim_step(AdamParams(learning_rate=job["learningRate"]))
            .result(timeout=TIMEOUT)
            .metrics
        )
        # The larger of the trainer's count and this script's own, so the meter never runs behind.
        meter.add(train=max(metrics.get("num_tokens") or 0, trained))
        # A step counts once its checkpoint is saved, so the adapter reported always exists.
        sampler = training.save_weights_and_get_sampling_client(f"step-{done + 1}")
        done += 1
        emit(
            {
                "event": "step",
                "step": done,
                "groups": len(chosen),
                "usable": usable,
                "answers": len(scores),
                # The reward is above 0 exactly when the answer has code.
                "withCode": sum(1 for score in scores if score["reward"] > 0),
                "meanReward": sum(score["reward"] for score in scores) / len(scores),
                "meanFindings": sum(score["findings"] for score in scores) / len(scores),
                "spentUsd": meter.spent,
            }
        )
        yield done, sampler


def train(job, service, meter):
    done, sampler = 0, None
    try:
        for done, sampler in steps(job, service, meter):
            pass
    except Exception as problem:
        if done == 0:
            raise
        # Each finished step has a saved checkpoint at Baseten, so what the run trained is kept.
        reason = (
            str(problem)
            if isinstance(problem, Refused)
            else f"{type(problem).__name__}: {problem}"
        )
        note(
            f"training ended after {done} of {job['steps']} steps because step {done + 1} "
            f"failed. The adapter trained up to there is kept. {' '.join(reason.split())}"
        )
    if done == 0:
        raise Refused("No step was trained: no group of answers differed in reward.")
    # The path as returned: a serverless checkpoint's name can gain a suffix.
    adapter = sampler.checkpoint_path
    if adapter is None:
        # The SDK pins a checkpoint only once the trainer has published an update.
        raise Refused("Baseten saved no adapter: the trainer reports that it applied no update.")
    try:
        expires = service.get_checkpoint(adapter).expires_at
    except Exception as problem:
        # Only the expiry is read here: the adapter is saved, so it is reported without one.
        reason = " ".join(f"{type(problem).__name__}: {problem}".split())
        note(f"the adapter's expiry could not be read, so none is recorded. {reason}")
        expires = None
    return {
        "adapter": adapter,
        "steps": done,
        "spentUsd": meter.spent,
        "expiresAt": expires and expires.isoformat(),
    }


def sample(job, service, meter):
    count, limit = job["samples"], job["maxTokens"]
    encoded = None
    for target in job["targets"]:
        path = target["modelPath"]
        source = {"base_model": job["model"]} if path is None else {"model_path": path}
        client = service.create_sampling_client(scope="serverless", timeout=TIMEOUT, **source)
        emit({"event": "sampler", "samplerId": client.sampler_id, "target": target["name"]})
        tokenizer = client.get_tokenizer()
        if encoded is None:
            encoded = [
                (prompt, prompt_ids(tokenizer, job, prompt["text"])) for prompt in job["prompts"]
            ]
            # All or nothing: a comparison with answers missing would mislead.
            worst = len(job["targets"]) * sum(
                meter.cost(prefill=count * len(ids), sample=count * limit) for _, ids in encoded
            )
            if not meter.allows(worst):
                raise Refused(
                    f"The spend limit of ${meter.limit:g} is below the worst case of "
                    f"these samples, ${worst:.4f}."
                )
        for prompt, ids in encoded:
            response = client.sample(
                ModelInput.from_ints(ids),
                num_samples=count,
                sampling_params=SamplingParams(max_tokens=limit),
            )
            meter.add(
                prefill=count * len(ids),
                sample=sum(len(sequence.tokens) for sequence in response.sequences),
            )
            for index, sequence in enumerate(response.sequences):
                text = tokenizer.decode(sequence.tokens, skip_special_tokens=True)
                emit(
                    {
                        "event": "answer",
                        "promptId": prompt["id"],
                        "target": target["name"],
                        "index": index,
                        "text": text,
                        "score": job["score"] and scored(job, prompt["text"], text),
                    }
                )
        # One sampler at a time: a standalone sampler bills until it is inactive.
        client.deactivate()
    return {"spentUsd": meter.spent}


def stop_session(service):
    """Deactivates every run and standalone sampler of this session; returns their ids."""
    runs = service.list_runs()
    # A paired sampler stops with its run, and refuses to be stopped alone.
    paired = {run.sampler.id for run in runs if run.sampler}
    samplers = [sampler for sampler in service.list_samplers() if sampler.id not in paired]
    for run in runs:
        service.deactivate_run(run.id)
    for sampler in samplers:
        service.deactivate_sampler(sampler.id)
    return [run.id for run in runs], [sampler.id for sampler in samplers]


def brief(problem):
    """An error in a few words: its type and the start of its first line."""
    lines = str(problem).strip().splitlines()
    return f"{type(problem).__name__}: {lines[0][:80]}" if lines else type(problem).__name__


def stop_left_over(service, cleanup, runs, samplers):
    """Deactivates what a killed earlier process left active, each on its own.

    One that fails does not keep the others from being tried. Those that went
    inactive are added to `runs` and `samplers`, which the `stopped` event lists.
    """
    failed = []
    for kind, ids, deactivate, stopped in (
        ("run", cleanup["runs"], service.deactivate_run, runs),
        ("sampler", cleanup["samplers"], service.deactivate_sampler, samplers),
    ):
        for identifier in ids:
            try:
                deactivate(identifier)
                stopped.append(identifier)
            except Exception as problem:
                traceback.print_exc()
                failed.append(f"{kind} {identifier} ({brief(problem)})")
    if failed:
        raise Refused(
            "Could not deactivate what an earlier command left active: " + "; ".join(failed) + "."
        )


def main():
    signal.signal(signal.SIGINT, interrupted)
    signal.signal(signal.SIGTERM, interrupted)
    code = 1
    service = None
    runs, samplers = [], []
    try:
        job = json.loads(sys.stdin.buffer.read())
        service = ServiceClient()
        # What a killed earlier process left active goes first.
        stop_left_over(service, job["cleanup"], runs, samplers)
        meter = Meter(prices_of(service, job["model"]), job["maxUsd"])
        work = train if job["mode"] == "train" else sample
        emit({"event": "result", **work(job, service, meter)})
        code = 0
    except KeyboardInterrupt:
        code = 130
    except Refused as problem:
        emit({"event": "error", "message": str(problem)})
    except Exception as problem:
        traceback.print_exc()
        emit({"event": "error", "message": f"{type(problem).__name__}: {problem}"})
    finally:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        if service is not None:
            try:
                # The session's list also holds a run whose creation was interrupted.
                session_runs, session_samplers = stop_session(service)
                emit(
                    {
                        "event": "stopped",
                        "runs": runs + session_runs,
                        "samplers": samplers + session_samplers,
                    }
                )
            except Exception:
                traceback.print_exc()
                note("could not confirm that every run and sampler is inactive")
    return code


if __name__ == "__main__":
    sys.exit(main())
