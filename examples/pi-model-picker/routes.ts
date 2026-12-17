interface Route {
  provider: string
  baseUrl?: string
}

const localProviders = new Set([
  "llama.cpp",
  "llamacpp",
  "lm-studio",
  "lmstudio",
  "local",
  "ollama",
])

function isLocal({ provider, baseUrl }: Route): boolean {
  return (
    localProviders.has(provider)
    || /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/]|$)/iu.test(
      baseUrl ?? "",
    )
  )
}

export function routeTag(model: Route): string {
  if (model.provider === "maximal") return ""
  if (model.provider === "github-copilot") return "  [direct]"
  return isLocal(model) ? "  [local]" : "  [other]"
}

export function inactiveTypeName(type: string): string {
  switch (type) {
    case "decisions": {
      return "Decision model"
    }
    case "embeddings": {
      return "Embeddings"
    }
    case "image": {
      return "Image generation"
    }
    case "completion": {
      return "Text completion"
    }
    default: {
      return type.charAt(0).toUpperCase() + type.slice(1)
    }
  }
}

export function routeName(model: Route): string {
  if (model.provider === "maximal") return "GitHub Copilot via Maximal"
  if (model.provider === "github-copilot") return "GitHub Copilot · direct"
  if (model.provider === "ollama") return "Local via Ollama"
  return isLocal(model) ? `Local via ${model.provider}` : model.provider
}
