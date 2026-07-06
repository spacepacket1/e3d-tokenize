async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw Object.assign(new Error(body.message || `HTTP ${res.status}`), {
      status: res.status,
      code: body.code || body.error || body.reason,
      body,
    });
  }
  return body;
}

export class E3DMintClient {
  e3dBaseUrl = '';

  constructor({ e3dBaseUrl } = {}) {
    this.e3dBaseUrl = String(e3dBaseUrl || 'https://e3d.ai').replace(/\/+$/, '');
  }

  createMintSession({
    wallet,
    name,
    description,
    imageBuffer,
    animationContent,
    animationContentBase64,
    animationFilename,
    animationContentType,
    properties,
    source,
  } = {}) {
    return requestJson(`${this.e3dBaseUrl}/api/mint/session`, {
      method: 'POST',
      body: JSON.stringify({
        wallet,
        name,
        description,
        image: imageBuffer ? imageBuffer.toString('base64') : undefined,
        animationContent,
        animationContentBase64,
        animationFilename,
        animationContentType,
        properties,
        source,
      }),
    });
  }

  getMintSessionResult(sessionId) {
    return requestJson(`${this.e3dBaseUrl}/api/mint/session/${encodeURIComponent(sessionId)}/result`, {
      method: 'GET',
    });
  }
}
