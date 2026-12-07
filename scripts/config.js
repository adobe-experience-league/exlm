let edsConfigRequest;

export default function fetchSiteConfig() {
  if (window.hlx.edsConfig) return Promise.resolve(window.hlx.edsConfig);

  if (!edsConfigRequest) {
    edsConfigRequest = fetch(`${window.hlx.codeBasePath}/config.json`, {
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`EDS config request failed: ${response.status}`);
        }
        return response.json();
      })
      .then((config) => {
        window.hlx.edsConfig = config;
        return config;
      })
      .catch((error) => {
        edsConfigRequest = null;
        throw error;
      });
  }

  return edsConfigRequest;
}
