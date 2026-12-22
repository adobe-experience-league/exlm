# Voice search in the search-home preview: end to end

This is the local setup for the mic in the search bar and in the Ask AI (Brand Concierge) drawer. It is a
local-only preview. Do not expose any of these ports publicly. No secret appears in this repository: every secret is
read at run time from files outside git, listed below.

## How it works

```
Browser (localhost:3418)
  mic button -> LiveKit room -> Voice Platform (Stage) -> A2A agent (voice service on :8097, via the vpctl tunnel)
  spoken question -> submitted into Brand Concierge like a typed one
  Concierge answer -> short summary posted to /api/voice/answer -> the agent returns it -> Voice Platform speaks it
```

- `blocks/search-home/voice/` is the page code (the mic, the "Voice summary" card, the Concierge hand-over).
- `tools/search-home/server.js` forwards `/api/voice/session` and `/api/voice/answer` to the voice service. The routes
  only exist when `VOICE_SERVICE_ORIGIN` is set.
- The voice service is **not in this repository**. It is `demo/voice/exlm_voice.py` in the `AdobeEXL/cortex-console`
  repo (branch `UGP-17257`), which reuses that repo's tested voice package.
- The Brand Concierge is the only source of the answer. The voice reads a summary of it, and no Cortex call is made
  for voice itself. Cortex is only used for the page's own typed search results.

## What you need

| Need                                                                                         | Notes                                                                |
| :------------------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| Adobe VPN and SSO                                                                            | Stage Voice Platform and the tunnel are internal.                    |
| This repo on `ugp-17285-search`, `npm ci` done                                               | Node 20+. The `aem` CLI (`npm i -g @adobe/aem-cli`).                 |
| The `AdobeEXL/cortex-console` repo (branch `UGP-17257`) and a Python 3.14 virtual env for it | Provides the voice service.                                          |
| The `AdobeEXL/cortex` repo with a filled `.env_stage`                                        | The voice service reads its voice credentials from it.               |
| `vpctl` v0.4.0 or later                                                                      | Install steps below.                                                 |
| A headset                                                                                    | Use headphones, or the agent's voice is picked up as a new question. |

## 1. Install `vpctl`

`vpctl` is the Voice Platform developer CLI. It exposes your local voice service to Stage through a relay.

1. Open the Voice Platform _Local development_ guide and follow its installer (SSO required):
   https://adobe-ai-core-services.github.io/voice_platform-docs/docs/local-development/
   If the guide asks for GitHub access, run `gh auth login` first.
2. The installer puts the binary in `~/.local/bin/vpctl` and creates `~/.config/vpctl/profiles.yaml` with a `stage`
   profile and `dev: <your user name>`.
3. If your shell says `vpctl: command not found`, `~/.local/bin` is not on your `PATH`. Add it:
   ```bash
   echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
   source ~/.zshrc
   vpctl version          # expect v0.4.0 or later
   ```
4. Load the relay tokens. They come from the LDAP-gated Secret Share linked in VOICE-892. Run once per token, and
   paste the token when asked. Never paste it into a chat or a file in a repository:
   ```bash
   vpctl config set-token
   vpctl config set-token        # the team tunnel token, the second one
   vpctl config show             # tokens appear redacted
   vpctl relay doctor            # every line should pass
   ```
5. `dev` is your tunnel name (2 to 31 lowercase letters, digits and hyphens, starting with a letter). The start script
   uses `<your user>-exlm`, so keep the tunnel names to your own.

## 2. Secrets: where each one lives

| What                                                                                                                                                          | Where it goes                                            | In git? |
| :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------- | :------ |
| Voice IMS client ID, secret and PAC (`CORTEX_VOICE_STAGE_CLIENT_ID`, `CORTEX_VOICE_STAGE_CLIENT_SECRET`, `CORTEX_VOICE_STAGE_CLIENT_PAC`)                     | `$CORTEX_REPO/.env_stage` (default `~/dev/repos/cortex`) | No      |
| Relay token and team tunnel token                                                                                                                             | `~/.config/vpctl/` via `vpctl config set-token`          | No      |
| Search gateway credentials: `CORTEX_BASE_URL`, `IMS_BASE_URL`, `CORTEX_CLIENT_ID`, `CORTEX_CLIENT_SECRET`, `CORTEX_SERVICE_CODE` and the `COMMUNITY_*` values | `~/.config/exlm-search/.env`                             | No      |

Without the `COMMUNITY_*` values the Community tab fails, but search and voice still work.

## 3. Start everything

Use one terminal per row, in this order. Replace `<console>` with your `cortex-console` checkout.

| #   | Where       | Command                                                                                                 |
| :-- | :---------- | :------------------------------------------------------------------------------------------------------ |
| 1   | exlm clone  | `aem up --port 3001 --no-open --no-stop-other`                                                          |
| 2   | `<console>` | `demo/voice/start_exlm_voice.sh` (the voice service on port 8097, plus the `vpctl` tunnel `<you>-exlm`) |
| 3   | exlm clone  | `VOICE_SERVICE_ORIGIN=http://127.0.0.1:8097 npm run search:preview`                                     |

Then open http://localhost:3418, allow the microphone, and press the audio-lines button in the search bar. It opens
the Ask AI drawer and starts listening there. The page text is only mounted on `localhost` and `127.0.0.1`.

`VOICE_SERVICE_ORIGIN` is just the address of the voice service. It is not a secret. Without it the gateway leaves
voice off and the mic is hidden.

### The voice service's own requirements (in `cortex-console`)

- Install the console with `uv sync --frozen --python 3.14 --group dev`. `uv.lock` resolves everything from public
  PyPI, so no Artifactory login is needed to run the demo.
- If `uv sync` fails building `httptools` on your Mac, reuse a working console venv and set `CONSOLE_VENV` to it. The
  start script then also needs `/tmp/a2a-only`, a folder holding only the packages that venv lacks (`a2a-sdk` and its
  dependencies). The script says so if that folder is missing.
- Optional settings: `VOICE_PORT` (default 8097), `RELAY_NAME` (default `<user>-exlm`), `CORTEX_REPO` (default
  `~/dev/repos/cortex`), `CONSOLE_VENV` (default `~/dev/repos/cortex-console/.venv`), `IMS_BASE_URL`.

### The typed-search backend (not voice)

The page's own search results come from a Cortex that accepts the gateway's client with real IMS auth. See
`tools/search-home/README.md` and the console's `docs/voice-demo.md`, section _Voice in the exlm search-home preview_.

## 4. Check it works

1. `curl -s -o /dev/null -w "%{http_code}\n" localhost:3418/` returns 200.
2. `curl -s -X POST localhost:3418/api/voice/session -H 'content-type: application/json' -d '{}' -o /dev/null -w "%{http_code}\n"`
   returns 200 once the voice service and `VOICE_SERVICE_ORIGIN` are in place. A 404 means `VOICE_SERVICE_ORIGIN` is not set.
3. In the browser, ask "How do I create a segment in Customer Journey Analytics?". Your words appear in the drawer's
   input, the Concierge answers, and the voice then speaks a short summary while the red "Voice summary" card types it.

## Troubleshooting

| Symptom                                                       | Likely cause and fix                                                     |
| :------------------------------------------------------------ | :----------------------------------------------------------------------- |
| `vpctl: command not found`                                    | `~/.local/bin` is not on `PATH`. See step 1.3.                           |
| `vpctl relay up` fails to connect                             | Not on VPN, or the tokens are missing. Run `vpctl relay doctor`.         |
| No mic button                                                 | `VOICE_SERVICE_ORIGIN` is not set, or the page is not on `localhost`.    |
| The agent answers, but the Concierge never searches           | See the console doc, _If a spoken question never reaches the Concierge_. |
| The agent says it could not reach the answer after about 45 s | The Concierge took too long or failed. Ask again.                        |
| Voice replies in English only                                 | The Concierge refuses other languages in Stage.                          |
| The agent hears itself                                        | Use headphones.                                                          |

## Limits

One voice session at a time. Voice is local-only: a production rollout needs a deployed `/a2a` route and voice
service. Audio is processed by Voice Platform Stage.
