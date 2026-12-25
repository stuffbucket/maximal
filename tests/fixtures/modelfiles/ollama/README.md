Modelfiles copied verbatim from Ollama's documentation
(https://docs.ollama.com/modelfile): the Mario example and the
`ollama show --modelfile llama3.2` output. The parser tests use them to pin
the errors Maximal gives for files written for Ollama.

`quoted-show.Modelfile` is written for these tests in the shape
`ollama show --modelfile` exports: multi-line `SYSTEM` and `LICENSE` values
quoted with a single `"`, and a `TEMPLATE` quoted with `"""`.
