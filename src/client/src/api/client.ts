export type ApiError = {
  error?: {
    code: string;
    message: string;
    details?: string[];
  };
};

const baseUrl = import.meta.env.VITE_API_BASE_URL ?? "";

/**
 * `Content-Type: application/json` SO quando ha corpo.
 *
 * POR QUE: o Fastify recusa uma requisicao que declara corpo JSON e nao envia
 * nenhum (`FST_ERR_CTP_EMPTY_JSON_BODY`), e a recusa vira 400 com codigo
 * `INTERNAL_ERROR`. As mutacoes sem corpo — `assumir`, `liberar` e `renovar` da
 * curadoria — caiam exatamente nisso: o botao "Assumir tarefa" nao funcionava no
 * navegador, e a mensagem nao dizia por que. Reproduzido contra a aplicacao em
 * execucao; nenhum teste pegava porque `inject` sem `payload` tambem nao manda
 * `content-type`, entao o teste nao reproduzia o navegador.
 */
function cabecalhos(options: RequestInit): HeadersInit {
  const temCorpo = options.body !== undefined && options.body !== null;
  return temCorpo
    ? { "Content-Type": "application/json", ...(options.headers ?? {}) }
    : { ...(options.headers ?? {}) };
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    credentials: "include",
    headers: cabecalhos(options)
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiError;
    throw new Error(body.error?.message ?? "Falha de comunicação com o servidor.");
  }

  return (await response.json()) as T;
}
