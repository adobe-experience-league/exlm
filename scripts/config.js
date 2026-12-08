let configRequest;

export default function fetchSiteConfig() {
  if (window.config) return Promise.resolve(window.config);

  if (!configRequest) {
    configRequest = fetch(`${window.hlx.codeBasePath}/config.json`, {
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`config request failed: ${response.status}`);
        }
        return response.json();
      })
      .then((siteConfig) => {
        window.config = siteConfig;
        return siteConfig;
      })
      .catch((error) => {
        configRequest = null;
        throw error;
      });
  }

  return configRequest;
}
