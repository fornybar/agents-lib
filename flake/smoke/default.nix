# Smoke tests: every wrapper answers one prompt from a local mock model API.
# They run in the build sandbox, without network or credentials. Repo-only:
# a consumer of the core module configures its own providers.
{
  perSystem =
    {
      pkgs,
      lib,
      config,
      ...
    }:
    let
      port = 18080;
      origin = "http://127.0.0.1:${toString port}";
      prompt = "Reply with exactly OK and no other text.";

      mockModelApi = pkgs.writers.writePython3Bin "mock-model-api" {
        flakeIgnore = [
          "E501"
          "W503"
        ];
      } (builtins.readFile ./mock-model-api.py);

      # `run` prints the agent's answer on stdout; `requests` is a jq filter that
      # must be true for the request log (one JSON array of all requests).
      smoke =
        name:
        {
          run,
          requests,
        }:
        pkgs.runCommand "smoke-${name}"
          {
            nativeBuildInputs = [
              mockModelApi
              pkgs.jq
              pkgs.coreutils
            ];
          }
          ''
            export HOME="$TMPDIR/home" XDG_CONFIG_HOME="$TMPDIR/home/.config" \
              XDG_DATA_HOME="$TMPDIR/home/.local/share" XDG_CACHE_HOME="$TMPDIR/home/.cache" \
              XDG_STATE_HOME="$TMPDIR/home/.local/state"
            mkdir -p "$HOME" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME" "$XDG_STATE_HOME"
            cd "$TMPDIR"

            mock-model-api --port ${toString port} --port-file port --log requests.jsonl 2>mock.log &
            for _ in $(seq 100); do [ -s port ] && break; sleep 0.1; done
            [ -s port ] || { echo "mock-model-api did not start" >&2; cat mock.log >&2; exit 1; }

            status=0
            timeout 120 ${pkgs.writeShellScript "run-${name}" run} > answer 2> agent.log < /dev/null || status=$?
            last="$(sed -E 's/\x1B\[[0-9;?]*[ -/]*[@-~]//g' answer | tr -d '\r' | sed '/^[[:space:]]*$/d' | tail -n 1 | xargs)"

            fail() {
              echo "smoke-${name}: $1" >&2
              echo "---- answer ----" >&2; cat answer >&2
              echo "---- agent stderr (last 40 lines) ----" >&2; tail -n 40 agent.log >&2
              echo "---- requests ----" >&2; jq -c '{method, path, model: .body.model?}' requests.jsonl >&2 || true
              echo "---- mock log (last 20 lines) ----" >&2; tail -n 20 mock.log >&2
              exit 1
            }
            [ "$status" -eq 0 ] || fail "agent exited $status"
            [ "$last" = OK ] || fail "expected OK, got '$last'"
            [ -s requests.jsonl ] || fail "the agent sent no request to the mock"
            jq -s -e ${lib.escapeShellArg requests} requests.jsonl > /dev/null \
              || fail "the requests do not match: ${lib.escapeShellArg requests}"
            touch "$out"
          '';

      apply = name: cfg: (config.packages.${name}.configuration.apply cfg).wrapper;
      exe = drv: lib.getExe drv;
    in
    {
      packages.mock-model-api = mockModelApi;

      checks = {
        smoke-claude = smoke "claude" {
          run = ''
            export ANTHROPIC_BASE_URL=${origin} ANTHROPIC_API_KEY=mock-key
            exec ${exe config.packages.claude} --print --model mock-model --tools "" \
              --no-session-persistence ${lib.escapeShellArg prompt}
          '';
          requests = ''
            any(.[]; .path | startswith("/v1/messages"))
            and any(.[]; .body.model? == "mock-model" and .headers."x-api-key" == "mock-key")
          '';
        };

        smoke-codex = smoke "codex" {
          run = ''
            export MOCK_API_KEY=mock-key
            ${exe config.packages.codex} exec --skip-git-repo-check --sandbox read-only \
              -c 'model_provider="mock"' \
              -c 'model_providers.mock={name="mock",base_url="${origin}/v1",wire_api="responses",env_key="MOCK_API_KEY"}' \
              -m mock-model --output-last-message "$TMPDIR/last" ${lib.escapeShellArg prompt} >&2
            cat "$TMPDIR/last"
          '';
          requests = ''
            any(.[]; .path == "/v1/responses" and .body.model == "mock-model"
              and .headers.authorization == "Bearer mock-key")
          '';
        };

        smoke-pi = smoke "pi" {
          run = ''
            exec ${
              exe (
                apply "pi" {
                  models.providers.mock = {
                    baseUrl = "${origin}/v1";
                    api = "openai-completions";
                    apiKey = "mock-key";
                    models = [ { id = "mock-model"; } ];
                  };
                }
              )
            } --print --no-tools --no-context-files --model mock/mock-model ${lib.escapeShellArg prompt}
          '';
          requests = ''
            any(.[]; .path == "/v1/chat/completions" and .body.model == "mock-model"
              and .headers.authorization == "Bearer mock-key")
          '';
        };

        smoke-omp = smoke "omp" {
          run = ''
            exec ${
              exe (
                apply "omp" {
                  models.providers.mock = {
                    baseUrl = "${origin}/v1";
                    api = "openai-completions";
                    apiKey = "mock-key";
                    models = [ { id = "mock-model"; } ];
                  };
                }
              )
            } --print --no-tools --no-skills --no-extensions --model mock/mock-model ${lib.escapeShellArg prompt}
          '';
          requests = ''
            any(.[]; .path == "/v1/chat/completions" and .body.model == "mock-model"
              and .headers.authorization == "Bearer mock-key")
          '';
        };

        smoke-opencode = smoke "opencode" {
          run = ''
            export OPENCODE_DISABLE_MODELS_FETCH=true OPENCODE_DISABLE_AUTOUPDATE=true
            exec ${
              exe (
                apply "opencode" {
                  settings = {
                    model = "mock/mock-model";
                    small_model = "mock/mock-model";
                    provider.mock = {
                      npm = "@ai-sdk/openai-compatible";
                      name = "Mock";
                      options = {
                        baseURL = "${origin}/v1";
                        apiKey = "mock-key";
                      };
                      models.mock-model.name = "Mock model";
                    };
                  };
                }
              )
            } run ${lib.escapeShellArg prompt}
          '';
          requests = ''
            any(.[]; .path == "/v1/chat/completions" and .body.model == "mock-model"
              and .headers.authorization == "Bearer mock-key")
          '';
        };
      };
    };
}
