/** One deadline includes headers AND body consumption. No automatic write retries. */
export async function quoteRequest(
  fetcher: typeof fetch, input: RequestInfo | URL, init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const signal = init?.signal
    ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      (async () => {
        const response = await fetcher(input, { ...init, signal });
        const body = await response.arrayBuffer();
        return new Response([204, 205, 304].includes(response.status) ? null : body, {
          status: response.status, statusText: response.statusText, headers: response.headers,
        });
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("QUOTE_REQUEST_TIMEOUT"));
        }, 20_000);
      }),
    ]);
  } finally {
    clearTimeout(timer!);
  }
}
