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
        const publicConfig = siteConfig?.public;
        if (!publicConfig || typeof publicConfig !== 'object' || Array.isArray(publicConfig)) {
          throw new Error('config is missing public');
        }
        window.config = publicConfig;
        return publicConfig;
      })
      .catch((error) => {
        configRequest = null;
        throw error;
      });
  }

  return configRequest;
}
