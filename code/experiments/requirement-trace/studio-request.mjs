import http from 'node:http';

// Structural feedback can outlive fetch's default response-header timeout.
// A stopped wait does not roll back the server. Read its receipt before any retry.
export function postStudioTurn(baseUrl, route, body, deadlineMs) {
  return new Promise((resolve, reject) => {
    const request = http.request(baseUrl + route, {
      method: 'POST', headers: {'content-type':'application/json'}, signal: AbortSignal.timeout(deadlineMs),
    }, response => {
      let bytes = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { bytes += chunk; });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const data = JSON.parse(bytes);
          if (response.statusCode >= 300) {
            throw Object.assign(Error(`${route} HTTP ${response.statusCode}`), {code:data.error});
          }
          resolve(data);
        } catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
    request.end(JSON.stringify(body));
  });
}
