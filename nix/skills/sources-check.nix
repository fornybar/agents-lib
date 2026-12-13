{ coreLib, pkgs, ... }:
let
  inherit (pkgs) lib;
  fixtureRoot = ../test-fixtures/skill-sources;
  fixtureSource = fixtureRoot + "/external";
  fixtureLocal = fixtureRoot + "/local";
  invalidRoot = fixtureRoot + "/invalid";

  skillSet = coreLib.mkSkillSet {
    inherit pkgs;
    sources = [ fixtureSource ];
    localSkills = [
      {
        name = "fixture-local-multi-part";
        path = fixtureLocal;
      }
    ];
  };

  trySource =
    source:
    builtins.tryEval (
      (lib.evalModules {
        modules = [
          ./module.nix
          {
            options.pkgs = lib.mkOption { type = lib.types.raw; };
            config.pkgs = pkgs;
            config.agents.skillSources = [ source ];
          }
        ];
      }).config.agents.skillSet.drvPath
    );
  contextStoreString = toString pkgs.hello;
  sourceTypeChecks = {
    pathLiteral = trySource fixtureSource;
    package = trySource pkgs.hello;
    storeString = trySource contextStoreString;
    contextlessStoreString = trySource (builtins.unsafeDiscardStringContext contextStoreString);
    contextlessOutsideStore = trySource "/tmp/not-a-store-skill-source";
  };

  materializedInvalidRoot = builtins.path {
    path = invalidRoot;
    name = "invalid-skill-sources";
  };
  invalidSpec =
    name:
    pkgs.writeText "invalid-skill-${name}.json" (
      builtins.toJSON {
        sources = [ { path = "${materializedInvalidRoot}/${name}"; } ];
        localSkills = [ ];
      }
    );
  invalidSpecs = {
    descriptionEmpty = invalidSpec "description-empty";
    descriptionTooLong = invalidSpec "description-too-long";
    duplicateKey = invalidSpec "duplicate-key";
    duplicateNames = invalidSpec "duplicate-names";
    invalidName = invalidSpec "invalid-name";
    nameTooLong = invalidSpec "name-too-long";
    nameType = invalidSpec "name-type";
    notMapping = invalidSpec "not-mapping";
    unclosed = invalidSpec "unclosed";
    unsafeSymlink = invalidSpec "unsafe-symlink";
    localNameMismatch =
      let
        materialized = builtins.path {
          path = fixtureLocal;
          name = "invalid-skill-local-name-mismatch-source";
        };
      in
      pkgs.writeText "invalid-skill-local-name-mismatch.json" (
        builtins.toJSON {
          sources = [ ];
          localSkills = [
            {
              expectedName = "fixture-local";
              configuredName = "fixture-local";
              path = toString materialized;
            }
          ];
        }
      );
  };

in
assert lib.assertMsg sourceTypeChecks.pathLiteral.success "path literal source rejected";
assert lib.assertMsg sourceTypeChecks.package.success "package source rejected";
assert lib.assertMsg sourceTypeChecks.storeString.success "context-bearing store string rejected";
assert lib.assertMsg (
  !sourceTypeChecks.contextlessStoreString.success
) "contextless store string accepted";
assert lib.assertMsg (
  !sourceTypeChecks.contextlessOutsideStore.success
) "contextless out-of-store string accepted";
pkgs.runCommand "check-skill-sources"
  {
    nativeBuildInputs = [
      skillSet.collector
      pkgs.python3
    ];
  }
  ''
    test -d ${skillSet}/skills/fixture-local-multi-part
    test ! -L ${skillSet}/skills/fixture-local-multi-part
    test -d ${skillSet}/skills/fixture-external
    test ! -L ${skillSet}/skills/fixture-external
    test -d ${skillSet}/skills/fixture-nested
    test ! -L ${skillSet}/skills/fixture-nested
    test -f ${skillSet}/skills/fixture-local-multi-part/SKILL.md
    test -f ${skillSet}/skills/fixture-external/SKILL.md
    test -f ${skillSet}/skills/fixture-nested/SKILL.md
    test -x ${skillSet}/skills/fixture-external/run.sh
    test -L ${skillSet}/skills/fixture-external/run-link
    test "$(readlink ${skillSet}/skills/fixture-external/run-link)" = "run.sh"

    test -d ${skillSet}/.claude/skills
    test ! -L ${skillSet}/.claude/skills
    for name in fixture-external fixture-local-multi-part fixture-nested; do
      test -L "${skillSet}/.claude/skills/$name"
      test "$(readlink "${skillSet}/.claude/skills/$name")" = "../../skills/$name"
    done

    python3 - ${skillSet}/manifest.json <<'PY'
    import json
    import sys

    with open(sys.argv[1], encoding="utf-8") as stream:
        manifest = json.load(stream)
    assert [skill["name"] for skill in manifest["skills"]] == [
        "fixture-external",
        "fixture-local-multi-part",
        "fixture-nested",
    ]
    PY

    expect_failure() {
      spec="$1"
      pattern="$2"
      output="$(mktemp -d)/bundle"
      log="$(mktemp)"
      if collect-skills "$spec" "$output" >"$log" 2>&1; then
        echo "collector unexpectedly accepted $spec" >&2
        exit 1
      fi
      grep -F "$pattern" "$log" >/dev/null
    }

    expect_failure ${invalidSpecs.descriptionEmpty} \
      "frontmatter 'description' must be a non-empty string"
    expect_failure ${invalidSpecs.descriptionTooLong} \
      "frontmatter 'description' exceeds 1024 characters"
    expect_failure ${invalidSpecs.duplicateKey} "found duplicate key 'name'"
    expect_failure ${invalidSpecs.duplicateNames} "duplicate skill name 'duplicate-fixture'"
    expect_failure ${invalidSpecs.invalidName} "invalid skill name 'Invalid_Name'"
    expect_failure ${invalidSpecs.nameTooLong} "frontmatter 'name' exceeds 64 characters"
    expect_failure ${invalidSpecs.nameType} "frontmatter 'name' must be a string"
    expect_failure ${invalidSpecs.notMapping} "frontmatter must be a YAML mapping"
    expect_failure ${invalidSpecs.unclosed} "frontmatter is not closed"
    expect_failure ${invalidSpecs.unsafeSymlink} "symlink escapes skill directory"
    expect_failure ${invalidSpecs.localNameMismatch} \
      "does not match frontmatter name 'fixture-local-multi-part'"

    touch "$out"
  ''
