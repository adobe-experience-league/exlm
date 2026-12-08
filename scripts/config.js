let localeConfig;

export default function fetchSiteLocaleConfig() {
  if (window.hlx.config) return Promise.resolve(window.hlx.config);

  if (!localeConfig) {
    localeConfig = fetch(`${window.hlx.codeBasePath}/config.json`, {
      signal: AbortSignal.timeout(5000),
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`config request failed: ${response.status}`);
        }
        return response.json();
      })
      .then((config) => {
        window.hlx.config = config;
        return config;
      })
      .catch((error) => {
        localeConfig = null;
        throw error;
      });
  }

  return localeConfig;
}
