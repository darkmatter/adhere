"""Stand-in for the `baseten.loops` SDK, used by the tests through PYTHONPATH.

It makes no network calls. Every call is appended as one JSON line
(`{"method": ..., "args": {...}}`) to the file named by BASETEN_LOOPS_STAND_IN_LOG.
BASETEN_LOOPS_STAND_IN_FAIL=<method> makes that method raise, and
BASETEN_LOOPS_STAND_IN_HANG=<method> makes it sleep until it is interrupted.
BASETEN_LOOPS_STAND_IN_FAIL_AFTER=<n> makes the method fail only once `optim_step` has
been called n times.
BASETEN_LOOPS_STAND_IN_ALIKE_AFTER=<n> makes a run's sampler return only the clean
answer once `optim_step` has been called n times, so no later group can be trained on.
A client's `deactivate()` is logged as `deactivate_run` or `deactivate_sampler`.
The key must equal BASETEN_LOOPS_STAND_IN_KEY, or `stand-in` when that is not set.
"""

import dataclasses
import datetime
import json
import os
import time

__version__ = "0.0.0+stand-in"

RUN_ID = "fake-run"
SESSION_ID = "fake-session"

CLEAN = "Here is the function.\n\n```ts\nexport const add = (a: number, b: number): number => a + b;\n```\n"
WITH_ANY = "```ts\nexport const add = (a: any, b: any) => a + b;\n```\n"
NO_CODE = "I cannot write that without more context."
MIX = (CLEAN, WITH_ANY, NO_CODE)

_CREATED_AT = datetime.datetime(2026, 12, 21, tzinfo=datetime.timezone.utc)
_EXPIRES_AT = datetime.datetime(2027, 1, 20, tzinfo=datetime.timezone.utc)


def _plain(value):
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return {field.name: _plain(getattr(value, field.name)) for field in dataclasses.fields(value)}
    if isinstance(value, dict):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    if isinstance(value, (datetime.datetime, datetime.date)):
        return value.isoformat()
    return value


# How many times `optim_step` was called: what the two *_AFTER switches count.
_optim_steps = 0


def _call(method, **args):
    """Record one call, then fail or hang when the environment asks for it."""
    path = os.environ.get("BASETEN_LOOPS_STAND_IN_LOG")
    if path:
        with open(path, "a", encoding="utf-8") as log:
            log.write(json.dumps({"method": method, "args": _plain(args)}) + "\n")
    fail_after = int(os.environ.get("BASETEN_LOOPS_STAND_IN_FAIL_AFTER", "0"))
    if os.environ.get("BASETEN_LOOPS_STAND_IN_FAIL") == method and _optim_steps >= fail_after:
        raise RuntimeError(f"stand-in failure in {method}")
    if os.environ.get("BASETEN_LOOPS_STAND_IN_HANG") == method:
        while True:
            time.sleep(3600)


class _Future:
    """What `forward_backward` and `optim_step` return: the work is already done."""

    def __init__(self, value):
        self._value = value

    def result(self, timeout=None):
        return self._value


# Training inputs and configuration.


@dataclasses.dataclass(frozen=True)
class ModelInput:
    chunks: list

    @classmethod
    def from_ints(cls, tokens):
        return cls(chunks=[int(token) for token in tokens])

    def to_ints(self):
        return list(self.chunks)

    @property
    def length(self):
        return len(self.chunks)


@dataclasses.dataclass(frozen=True)
class TensorData:
    data: list
    dtype: str
    shape: list = None

    def __post_init__(self):
        if self.dtype not in ("int64", "float32"):
            raise ValueError(f"unknown dtype {self.dtype}")
        if self.shape is not None and list(self.shape) != [len(self.data)]:
            raise ValueError(f"data of length {len(self.data)} does not match shape {self.shape}")


@dataclasses.dataclass(frozen=True)
class Datum:
    model_input: ModelInput
    loss_fn_inputs: dict


@dataclasses.dataclass
class SamplingParams:
    max_tokens: int = None
    temperature: float = 1.0
    top_p: float = 1.0
    top_k: int = -1
    min_p: float = 0.0
    seed: int = None
    stop: object = None
    structured_outputs: dict = None


@dataclasses.dataclass(frozen=True)
class AdamParams:
    learning_rate: float = 1e-4
    beta1: float = 0.9
    beta2: float = 0.95
    eps: float = 1e-12
    weight_decay: float = 0.0
    grad_clip_norm: float = 1.0


# Results and handles.


@dataclasses.dataclass
class SampledSequence:
    tokens: list
    logprobs: list
    stop_reason: str
    text: str = None
    sequence_id: str = None


@dataclasses.dataclass
class SampleResponse:
    sequences: list
    policy_version: int = 0
    prompt_logprobs: list = None
    topk_prompt_logprobs: list = None
    prompt_token_ids: list = None


@dataclasses.dataclass(frozen=True)
class ForwardBackwardOutput:
    loss: float
    metrics: dict
    loss_fn_outputs: list


@dataclasses.dataclass(frozen=True)
class OptimStepResponse:
    metrics: dict


@dataclasses.dataclass
class ServerlessPricing:
    cost_per_million_uncached_prefill_tokens: float = 0.15
    cost_per_million_cached_prefill_tokens: float = 0.075
    cost_per_million_sample_tokens: float = 0.6
    cost_per_million_train_tokens: float = 1.2


@dataclasses.dataclass
class SupportedModel:
    model_name: str
    max_seq_len: int = 32768
    max_context_length: int = 32768
    max_enabled_seq_len: int = 32768
    enabled: bool = True
    enablement_details: object = None
    serverless: bool = True
    serverless_pricing: ServerlessPricing = dataclasses.field(default_factory=ServerlessPricing)


class _AnyName(str):
    """A model name equal to every name, so whichever model the job requests is listed."""

    def __eq__(self, other):
        return isinstance(other, str)

    def __ne__(self, other):
        return not isinstance(other, str)

    __hash__ = str.__hash__


@dataclasses.dataclass
class ServerCapabilities:
    supported_models: list


@dataclasses.dataclass
class Checkpoint:
    id: str
    checkpoint_id: str
    base_model: str
    path: str
    created_at: datetime.datetime = _CREATED_AT
    expires_at: datetime.datetime = _EXPIRES_AT
    lora_adapter_config: object = None


@dataclasses.dataclass
class Sampler:
    id: str
    base_model: str
    created_at: datetime.datetime = _CREATED_AT
    status: str = "ACTIVE"

    @property
    def is_inactive(self):
        return self.status == "INACTIVE"


@dataclasses.dataclass
class Run:
    id: str
    name: str
    base_model: str
    created_at: datetime.datetime = _CREATED_AT
    status: str = "ACTIVE"
    sampler: Sampler = None

    @property
    def is_inactive(self):
        return self.status == "INACTIVE"


class Tokenizer:
    """Byte-level: one token per UTF-8 byte."""

    def apply_chat_template(
        self,
        conversation,
        add_generation_prompt=False,
        tokenize=True,
        return_dict=False,
        **kwargs,
    ):
        _call(
            "apply_chat_template",
            conversation=conversation,
            add_generation_prompt=add_generation_prompt,
            tokenize=tokenize,
            return_dict=return_dict,
            **kwargs,
        )
        text = "".join(f"<|{message['role']}|>\n{message['content']}\n" for message in conversation)
        if add_generation_prompt:
            text += "<|assistant|>\n"
        if not tokenize:
            return text
        ids = list(text.encode("utf-8"))
        return {"input_ids": ids, "attention_mask": [1] * len(ids)} if return_dict else ids

    def encode(self, text, **kwargs):
        _call("encode", text=text, **kwargs)
        return list(text.encode("utf-8"))

    def decode(self, token_ids, skip_special_tokens=False, **kwargs):
        _call("decode", token_ids=token_ids, skip_special_tokens=skip_special_tokens, **kwargs)
        return bytes(token_ids).decode("utf-8", errors="replace")


class SamplingClient:
    def __init__(self, sampler, answers, checkpoint_path, run=None):
        self._sampler = sampler
        self._answers = answers
        self._checkpoint_path = checkpoint_path
        self._run = run

    @property
    def sampler_id(self):
        return self._sampler.id

    @property
    def checkpoint_path(self):
        return self._checkpoint_path

    @property
    def checkpoint_name(self):
        return self._checkpoint_path.rsplit("/", 1)[-1] if self._checkpoint_path else None

    def get_base_model(self):
        return self._sampler.base_model

    def get_tokenizer(self):
        _call("get_tokenizer")
        return Tokenizer()

    def sample(
        self,
        prompt,
        num_samples=1,
        sampling_params=None,
        include_prompt_logprobs=False,
        topk_prompt_logprobs=0,
        **kwargs,
    ):
        _call(
            "sample",
            sampler_id=self.sampler_id,
            checkpoint_path=self._checkpoint_path,
            prompt=prompt,
            num_samples=num_samples,
            sampling_params=sampling_params,
            include_prompt_logprobs=include_prompt_logprobs,
            topk_prompt_logprobs=topk_prompt_logprobs,
            **kwargs,
        )
        limit = sampling_params.max_tokens if sampling_params else None
        sequences = []
        for index in range(num_samples):
            tokens = list(self._answers[index % len(self._answers)].encode("utf-8"))
            cut = limit is not None and len(tokens) > limit
            if cut:
                tokens = tokens[:limit]
            sequences.append(
                SampledSequence(
                    tokens=tokens,
                    logprobs=[-0.5] * len(tokens),
                    stop_reason="length" if cut else "stop",
                )
            )
        return SampleResponse(sequences=sequences)

    def deactivate(self):
        _call("deactivate_sampler", sampler_id=self.sampler_id)
        # The real SDK refuses to stop a run's paired sampler on its own (409); the run stops it.
        if self._run is not None:
            raise RuntimeError(f"sampler {self.sampler_id} is paired to run {self._run.id}; deactivate the run")
        self._sampler.status = "INACTIVE"

    def close(self):
        _call("close", sampler_id=self.sampler_id)


class TrainingClient:
    def __init__(self, run):
        self._run = run
        self._pending_tokens = 0
        self._saved = 0

    @property
    def run_id(self):
        return self._run.id

    def get_tokenizer(self):
        _call("get_tokenizer")
        return Tokenizer()

    def save_weights_and_get_sampling_client(self, name=None, *, record_stability_info=False):
        _call("save_weights_and_get_sampling_client", name=name, record_stability_info=record_stability_info)
        if self._run.sampler is None:
            raise RuntimeError("the run was created without with_sampler=True")
        self._saved += 1
        path = f"bt://loops:{self._run.id}/sampler_weights/{name or f'weights-{self._saved}'}"
        alike_after = os.environ.get("BASETEN_LOOPS_STAND_IN_ALIKE_AFTER")
        alike = alike_after is not None and _optim_steps >= int(alike_after)
        return SamplingClient(self._run.sampler, (CLEAN,) if alike else MIX, path, run=self._run)

    def forward_backward(self, data, loss_fn="cross_entropy", loss_fn_config=None, top_k_logprobs=0):
        _call(
            "forward_backward",
            data=data,
            loss_fn=loss_fn,
            loss_fn_config=loss_fn_config,
            top_k_logprobs=top_k_logprobs,
        )
        tokens = sum(datum.model_input.length for datum in data)
        self._pending_tokens += tokens
        outputs = [
            {"logprobs": TensorData(data=[-0.5] * datum.model_input.length, dtype="float32")} for datum in data
        ]
        return _Future(ForwardBackwardOutput(loss=0.0, metrics={"num_tokens": tokens}, loss_fn_outputs=outputs))

    def optim_step(self, adam_params):
        global _optim_steps
        _call("optim_step", adam_params=adam_params)
        metrics = {
            "num_tokens": self._pending_tokens,
            "learning_rate": adam_params.learning_rate,
            "lr": adam_params.learning_rate,
        }
        self._pending_tokens = 0
        _optim_steps += 1
        return _Future(OptimStepResponse(metrics=metrics))

    def deactivate(self):
        _call("deactivate_run", run_id=self._run.id)
        _stop(self._run)

    def close(self):
        _call("close", run_id=self._run.id)


def _stop(run):
    run.status = "INACTIVE"
    if run.sampler is not None:
        run.sampler.status = "INACTIVE"


class ServiceClient:
    def __init__(
        self,
        *,
        api_key=None,
        client_info=None,
        credentials=None,
        base_url=None,
        reuse_from_run_id=None,
        reuse_from_session_id=None,
        team=None,
        availability_model=None,
    ):
        key = api_key or os.environ.get("BASETEN_API_KEY")
        _call(
            "ServiceClient",
            has_api_key=bool(key),
            client_info=client_info or os.environ.get("BASETEN_LOOPS_CLIENT_INFO"),
        )
        # The key itself, not just a key: a masked or placeholder value must not pass.
        if key != os.environ.get("BASETEN_LOOPS_STAND_IN_KEY", "stand-in"):
            raise RuntimeError("401 Unauthorized: this is not the key the stand-in expects")
        self._runs = []
        self._samplers = []

    @property
    def session_id(self):
        return SESSION_ID

    def get_server_capabilities(self):
        _call("get_server_capabilities")
        return ServerCapabilities(supported_models=[SupportedModel(model_name=_AnyName("any-model"))])

    def create_lora_training_client(
        self,
        base_model,
        rank=32,
        replicas=1,
        seed=None,
        max_seq_len=None,
        timeout=600.0,
        ready_timeout=3600.0,
        sampler_timeout=None,
        wandb_config=None,
        with_sampler=False,
        name=None,
        sampler_num_replicas=None,
        scope=None,
        base_checkpoint=None,
        base_checkpoint_auth=None,
    ):
        _call(
            "create_lora_training_client",
            base_model=base_model,
            rank=rank,
            replicas=replicas,
            seed=seed,
            max_seq_len=max_seq_len,
            timeout=timeout,
            ready_timeout=ready_timeout,
            sampler_timeout=sampler_timeout,
            with_sampler=with_sampler,
            name=name,
            sampler_num_replicas=sampler_num_replicas,
            scope=scope,
            base_checkpoint=base_checkpoint,
        )
        sampler = Sampler(id=f"{RUN_ID}-sampler", base_model=base_model) if with_sampler else None
        run = Run(id=RUN_ID, name=name, base_model=base_model, sampler=sampler)
        self._runs.append(run)
        return TrainingClient(run)

    def create_sampling_client(
        self,
        base_model=None,
        timeout=None,
        ready_timeout=3600.0,
        model_path=None,
        max_seq_len=None,
        num_replicas=None,
        scope=None,
        record_stability_info=False,
    ):
        _call(
            "create_sampling_client",
            base_model=base_model,
            timeout=timeout,
            ready_timeout=ready_timeout,
            model_path=model_path,
            max_seq_len=max_seq_len,
            num_replicas=num_replicas,
            scope=scope,
            record_stability_info=record_stability_info,
        )
        if (base_model is None) == (model_path is None):
            raise ValueError("pass exactly one of base_model and model_path")
        sampler = Sampler(id=f"fake-sampler-{len(self._samplers) + 1}", base_model=base_model or "fake-base-model")
        self._samplers.append(sampler)
        # A saved adapter has learned the rules; the base model has not.
        return SamplingClient(sampler, (CLEAN,) if model_path else MIX, model_path)

    def get_checkpoint(self, path):
        _call("get_checkpoint", path=path)
        name = path.rsplit("/", 1)[-1]
        return Checkpoint(id=f"fake-checkpoint-{name}", checkpoint_id=name, base_model="fake-base-model", path=path)

    def list_runs(self):
        _call("list_runs")
        return list(self._runs)

    def list_samplers(self):
        _call("list_samplers")
        return [run.sampler for run in self._runs if run.sampler is not None] + list(self._samplers)

    def deactivate_run(self, run_id):
        _call("deactivate_run", run_id=run_id)
        for run in self._runs:
            if run.id == run_id:
                _stop(run)

    def deactivate_sampler(self, sampler_id):
        _call("deactivate_sampler", sampler_id=sampler_id)
        for sampler in self._samplers:
            if sampler.id == sampler_id:
                sampler.status = "INACTIVE"
