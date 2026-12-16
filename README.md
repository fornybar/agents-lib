# agents-lib

Nix wrappers for the coding agents
[`claude`](nix/agents/claude/README.md),
[`codex`](nix/agents/codex/README.md),
[`omp`](nix/agents/omp/README.md),
[`opencode`](nix/agents/opencode/README.md) and
[`pi`](nix/agents/pi/README.md). The agents themselves come from
[llm-agents.nix](https://github.com/numtide/llm-agents.nix). This flake adds:

- one MCP server registry, rendered into each agent's own config format;
- skills checked and bundled at build time, from local directories or pinned
  repositories;
- telemetry turned off in every agent;
- the MCP server packages [`mcp-azure`](nix/packages/mcp-azure/README.md) and
  [`mcp-grafana`](nix/packages/mcp-grafana/README.md);
- two opt-in Pi extensions: [`pi-linear-issue`](nix/agents/pi/extensions/linear-issue/README.md)
  and [pi-subagents](https://github.com/nicobailon/pi-subagents).

The wrappers configure no model provider. Use them with each agent's own
login, or configure a provider through `configuration.apply` or your own
flake, as shown below.

## Quick start

```bash
nix run github:fornybar/agents-lib#<agent>
```

## Installation

Add this repo as an input to your system flake. Its lock file pins the
upstream agents from llm-agents.nix, and the wrappers are tested against those
versions. Update the agents and the wrappers together with
`nix flake update agents-lib`.

Nix does not apply `nixConfig` from an input flake, so add the Numtide binary
cache to your system configuration. Without it, Nix compiles Codex and Pi from
source. The key in the example lets Nix accept any store path that Numtide
signs. Add it only if you trust Numtide. With `priority=50`, Nix asks
`cache.nixos.org` (priority 40) first and takes from Numtide only the paths
that `cache.nixos.org` does not have.

```nix
{
  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    agents-lib.url = "github:fornybar/agents-lib";
  };

  outputs = { nixpkgs, agents-lib, ... }: {
    nixosConfigurations.yourhost = nixpkgs.lib.nixosSystem {
      modules = [
        ({ pkgs, ... }: {
          nix.settings = {
            substituters = [ "https://cache.numtide.com?priority=50" ];
            trusted-public-keys = [
              "niks3.numtide.com-1:DTx8wZduET09hRmMtKdQDxNNthLQETkc/yaX7M4qK0g="
            ];
          };

          environment.systemPackages = [
            agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.codex
            agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.claude
          ];
        })
      ];
    };
  };
}
```

Do not point the `nixpkgs` input of `llm-agents` to your own `nixpkgs`. Nix
then compiles the agents from source. An older `nixpkgs` can also fail to
evaluate, because some packages in `llm-agents` need newer toolchains. To get
a newer agent release before this repo updates, set
`agents-lib.inputs.llm-agents.follows` to your own `llm-agents` input, and do
not set `follows` on that input. This repo does not test that combination.

## Configuration

Override configuration with `configuration.apply`. A custom `binName` installs
only that name, so one tool can be installed several times:

```nix
environment.systemPackages = [
  (agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.opencode.configuration.apply {
    mcp.enabled = [ "linear" ];
  }).wrapper

  (agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.opencode.configuration.apply {
    binName = "opencode-docs";
    mcp.enabled = [ "microsoft-learn" ];
  }).wrapper
];
```

The agent READMEs show the options for each agent.

### MCP servers

`mcp.registry` holds every known server and `mcp.enabled` picks the ones a
wrapper uses. The registry has `linear`, `microsoft-learn` and `azure`, all
off by default. Add your own:

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.claude.configuration.apply {
  mcp.registry.my-server = {
    transport = "http";
    url = "https://mcp.example.com/mcp";
    auth = { };
  };
  mcp.enabled = [ "my-server" ];
}).wrapper
```

### Immutable skill sources

Pin skill repositories as non-flake inputs, then pass their store paths:

```nix
{
  inputs = {
    nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";
    agents-lib.url = "github:fornybar/agents-lib";
    skill-deslop = {
      url = "github:stephenturner/skill-deslop";
      flake = false;
    };
  };

  outputs = { nixpkgs, agents-lib, skill-deslop, ... }: {
    nixosConfigurations.yourhost = nixpkgs.lib.nixosSystem {
      modules = [
        ({ pkgs, ... }: {
          environment.systemPackages = [
            (agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.codex.configuration.apply {
              agents.skillSources = [ skill-deslop.outPath ];
            }).wrapper
          ];
        })
      ];
    };
  };
}
```

Or fetch a repository directly. Build once with `pkgs.lib.fakeHash`, then use
the hash Nix reports:

```nix
(agents-lib.packages.${pkgs.stdenv.hostPlatform.system}.codex.configuration.apply {
  agents.skillSources = [
    (pkgs.fetchFromGitHub {
      owner = "stephenturner";
      repo = "skill-deslop";
      rev = "<full commit SHA>";
      hash = pkgs.lib.fakeHash;
    })
  ];
}).wrapper
```

Every `SKILL.md` found recursively is validated, and its skill directory is
copied into one bundle at build time. Symlinks must be relative and stay
inside the skill directory. Skills change only when you update the input or
the `rev` and `hash`; wrapper startup needs no network. Add only sources you
trust.

Codex has no custom skill-directory option, so its wrapper links the bundle at
`${CODEX_HOME:-$HOME/.codex}/skills/<skillLinkName>` (default
`agent-skills`). It replaces an existing path there only if that path points
to a previous bundle.

## Building your own wrapper set

To configure all agents the same way, for example for one company's model
gateway, import the core module into your own
[flake-parts](https://flake.parts) flake instead of applying configuration
per package:

```nix
{
  inputs = {
    agents-lib.url = "github:fornybar/agents-lib";
    nixpkgs.follows = "agents-lib/nixpkgs";
    flake-parts.follows = "agents-lib/flake-parts";
  };

  outputs =
    inputs:
    inputs.flake-parts.lib.mkFlake { inherit inputs; } (
      { config, ... }:
      {
        systems = [ "x86_64-linux" ];
        imports = [ inputs.agents-lib.modules.flake.core ];

        # Applied to every wrapper.
        wrapperModule =
          { lib, ... }:
          {
            mcp.enabled = [ "linear" ];
            # Register every skill under ./skills, enable one by default.
            agents.skills = lib.mkMerge [
              (config.agentsLib.mkSkillsFromDirectory ./skills)
              { create-plan.enable = lib.mkDefault true; }
            ];
          };

        # Applied to one wrapper.
        wrappedAgents.pi.configuration = {
          extensions.subagents.enable = true;
        };
      }
    );
}
```

Your flake then has `packages.<system>.<agent>` for every agent, plus the
checks of agents-lib run against your configuration. The module provides:

- `wrappedAgents.<agent>.configuration`: a wrapper module for one agent.
- `wrapperModule`: a wrapper module for every agent.
- `agentsLib`: the library functions `mkSkillsFromDirectory`, `mkSkillSet`,
  `mcp`, `wrapModule` and `evalWrapperModule`. It is not a flake output of
  your flake unless you export it. This flake exports it as `lib`.

The adapters are also exported one by one as `modules.wrapper.<agent>`, with
the shared schemas as `modules.wrapper.mcp` and `modules.wrapper.skills`.

## Telemetry

Every wrapper turns off the upstream tool's telemetry:

| Tool | Turned off with |
| --- | --- |
| `claude` | `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `DO_NOT_TRACK=1`, plus a forced `settings.env` entry that survives Claude Code's settings-to-environment import |
| `codex` | `otel.exporter`, `otel.metrics_exporter`, and `otel.trace_exporter` set to `none` (metrics default to `statsig`), `analytics.enabled=false` |
| `opencode` | `experimental.openTelemetry=false`, `share="disabled"`, `OTEL_SDK_DISABLED=true`, `OTEL_EXPORTER_OTLP_ENDPOINT=""`, `OPENCODE_DISABLE_SHARE=true` |
| `pi` | `enableAnalytics=false` |
| `omp` | `OTEL_SDK_DISABLED=true` |

The values use `lib.mkForce`: a normal `configuration.apply` override is
ignored, and an opposing `lib.mkForce` fails evaluation. A `preHook`, a
replaced config-file option, or a lower `lib.mkOverride` priority can still
turn telemetry back on.

## Development

- Format with `nix fmt`.
- Run all checks: `nix flake check`. The `smoke-<agent>` checks run each
  wrapper against `mock-model-api`, a local stand-in for the OpenAI and
  Anthropic APIs, inside the build sandbox: no network or credentials needed.
  Use the `mock-model-api` package the same way to test your own wrapper set.
- CI tests `x86_64-linux` only. `aarch64-linux` and `aarch64-darwin` are
  built from the same code but untested.

## Releases

Releases follow [semantic versioning](https://semver.org) and are cut from
[conventional commits](https://www.conventionalcommits.org). Pull requests are
squash-merged, so the PR title is the commit message and must be a
conventional commit (a check enforces it):

| Title starts with | Release |
| --- | --- |
| `feat:` | minor (`0.1.0` to `0.2.0`) |
| `fix:`, `perf:` | patch |
| `feat!:` or a `BREAKING CHANGE:` footer | minor while the version is below 1.0, major after |
| `docs:`, `test:`, `ci:`, `chore:`, `refactor:` | no release |

An update of the pinned `llm-agents` is a `fix(deps):`. A release pull request
collects the changes since the last tag. Merging it tags `vX.Y.Z` and updates
`CHANGELOG.md`. Pin a tag to follow releases:

```nix
agents-lib.url = "github:fornybar/agents-lib/v0.1.0";
```

## License

[MIT](LICENSE)
