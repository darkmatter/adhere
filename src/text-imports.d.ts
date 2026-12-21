/** Markdown imported `with { type: "text" }` is its contents. bun-types covers .txt but not .md. */
declare module "*.md" {
  const text: string;
  export default text;
}

/** The Loops script, imported the same way: Python as its text. */
declare module "*.py" {
  const text: string;
  export default text;
}
