{
  coreLib,
  packages,
  pkgs,
  ...
}:
let
  inherit (pkgs) lib;
  codexConfiguration = packages.codex.configuration;

  configured = codexConfiguration.apply {
    agents.skills.fixture-local-multi-part = {
      enable = true;
      path = ../../test-fixtures/skill-sources/local;
    };
  };
  disabled = codexConfiguration.apply { agents.skills = lib.mkForce { }; };
  linkName = configured.skillLinkName;
  oldSkillSet = coreLib.mkSkillSet {
    name = configured.agents.skillSetName;
    inherit pkgs;
    sources = [ ../../test-fixtures/skill-sources/external ];
    localSkills = [ ];
  };

  activation = configured.passthru.codexSkillActivation;
  cleanup = disabled.passthru.codexSkillActivation;
  expectedTarget = "${configured.agents.skillSet}/skills";
  oldTarget = "${oldSkillSet}/skills";
in
pkgs.runCommand "check-codex-skills"
  {
    nativeBuildInputs = [
      pkgs.coreutils
      pkgs.findutils
      pkgs.gnugrep
    ];
  }
  ''
    set -eu

    work="$TMPDIR/codex-skills"
    home="$work/home"
    codex_home="$work/custom-codex"
    mkdir -p "$home/.agents/skills" "$codex_home/skills"

    # Shared-agent links and neighboring paths stay intact.
    ln -s ${oldTarget}/fixture-external "$home/.agents/skills/shared-skill"
    printf 'shared marker\n' > "$home/.agents/skills/neighbor"
    shared_target="$(readlink "$home/.agents/skills/shared-skill")"

    # CODEX_HOME wins over HOME and activation creates one bundle link.
    HOME="$home" CODEX_HOME="$codex_home" ${activation}
    test -L "$codex_home/skills/${linkName}"
    test "$(readlink "$codex_home/skills/${linkName}")" = ${lib.escapeShellArg expectedTarget}
    # Bundle requires recursive scan; one-level compatibility consumers skip it.
    test ! -e "$codex_home/skills/${linkName}/SKILL.md"
    test -d "$codex_home/skills/${linkName}/fixture-local-multi-part"
    test ! -L "$codex_home/skills/${linkName}/fixture-local-multi-part"
    test ! -e "$home/.codex"
    test "$(readlink "$home/.agents/skills/shared-skill")" = "$shared_target"
    grep -qx 'shared marker' "$home/.agents/skills/neighbor"

    # Managed links from an older bundle are replaced through same-dir mv.
    rm "$codex_home/skills/${linkName}"
    ln -s ${oldTarget} "$codex_home/skills/${linkName}"
    activation_pids=
    for _ in $(seq 1 8); do
      HOME="$home" CODEX_HOME="$codex_home" ${activation} &
      activation_pids="$activation_pids $!"
    done
    for pid in $activation_pids; do
      wait "$pid"
    done
    test "$(readlink "$codex_home/skills/${linkName}")" = ${lib.escapeShellArg expectedTarget}
    test -z "$(find "$codex_home/skills" -maxdepth 1 -name '.${linkName}.*' -print -quit)"

    # Concurrent first activation converges without partial paths or leftovers.
    parallel_home="$work/parallel-codex"
    activation_pids=
    for _ in $(seq 1 8); do
      HOME="$home" CODEX_HOME="$parallel_home" ${activation} &
      activation_pids="$activation_pids $!"
    done
    for pid in $activation_pids; do
      wait "$pid"
    done
    test "$(readlink "$parallel_home/skills/${linkName}")" = ${lib.escapeShellArg expectedTarget}
    test -z "$(find "$parallel_home/skills" -maxdepth 1 -name '.${linkName}.*' -print -quit)"

    # User-owned file, directory, and symlink collisions are refused unchanged.
    for collision in file directory symlink; do
      collision_home="$work/collision-$collision"
      mkdir -p "$collision_home/skills"
      case "$collision" in
        file) printf 'mine\n' > "$collision_home/skills/${linkName}" ;;
        directory) mkdir "$collision_home/skills/${linkName}" ;;
        symlink) ln -s /tmp/unmanaged-codex-skills "$collision_home/skills/${linkName}" ;;
      esac
      if HOME="$home" CODEX_HOME="$collision_home" ${activation} 2>/dev/null; then
        echo "activation accepted unmanaged $collision collision" >&2
        exit 1
      fi
      case "$collision" in
        file) grep -qx mine "$collision_home/skills/${linkName}" ;;
        directory) test -d "$collision_home/skills/${linkName}" ;;
        symlink) test "$(readlink "$collision_home/skills/${linkName}")" = /tmp/unmanaged-codex-skills ;;
      esac
    done

    # Skills-root symlink is not trusted as parent for wrapper-owned state.
    parent_home="$work/parent-collision"
    mkdir -p "$parent_home" "$work/elsewhere"
    ln -s "$work/elsewhere" "$parent_home/skills"
    if HOME="$home" CODEX_HOME="$parent_home" ${activation} 2>/dev/null; then
      echo 'activation accepted symlinked skills parent' >&2
      exit 1
    fi
    test ! -e "$work/elsewhere/${linkName}"

    # Disabled configuration removes only its exact managed link.
    ln -s /tmp/neighbor-skill "$codex_home/skills/neighbor"
    HOME="$home" CODEX_HOME="$codex_home" ${cleanup}
    test ! -e "$codex_home/skills/${linkName}"
    test ! -L "$codex_home/skills/${linkName}"
    test "$(readlink "$codex_home/skills/neighbor")" = /tmp/neighbor-skill

    # Unset CODEX_HOME uses HOME/.codex without touching shared agent skills.
    unset CODEX_HOME
    HOME="$home" ${activation}
    test "$(readlink "$home/.codex/skills/${linkName}")" = ${lib.escapeShellArg expectedTarget}

    touch "$out"
  ''
