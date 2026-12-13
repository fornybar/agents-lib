{ lib }:
let
  collectorScript = ''
    import json
    import os
    from pathlib import Path
    import re
    import shutil
    import sys

    import yaml
    from yaml.constructor import ConstructorError


    NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


    class UniqueKeyLoader(yaml.SafeLoader):
        pass


    def construct_unique_mapping(loader, node, deep=False):
        mapping = {}
        for key_node, value_node in node.value:
            key = loader.construct_object(key_node, deep=deep)
            try:
                duplicate = key in mapping
            except TypeError as error:
                raise ConstructorError(
                    "while constructing a mapping",
                    node.start_mark,
                    "found an unhashable key",
                    key_node.start_mark,
                ) from error
            if duplicate:
                raise ConstructorError(
                    "while constructing a mapping",
                    node.start_mark,
                    f"found duplicate key {key!r}",
                    key_node.start_mark,
                )
            mapping[key] = loader.construct_object(value_node, deep=deep)
        return mapping


    UniqueKeyLoader.add_constructor(
        yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG,
        construct_unique_mapping,
    )


    class SkillError(Exception):
        pass


    def read_frontmatter(skill_file):
        try:
            text = skill_file.read_text(encoding="utf-8")
        except (OSError, UnicodeError) as error:
            raise SkillError(f"{skill_file}: cannot read SKILL.md: {error}") from error

        lines = text.splitlines()
        if not lines or lines[0] != "---":
            raise SkillError(f"{skill_file}: frontmatter must start with '---'")

        try:
            closing = lines.index("---", 1)
        except ValueError as error:
            raise SkillError(f"{skill_file}: frontmatter is not closed") from error

        yaml_text = "\n".join(lines[1:closing])
        try:
            frontmatter = yaml.load(yaml_text, Loader=UniqueKeyLoader)
        except yaml.YAMLError as error:
            raise SkillError(f"{skill_file}: invalid YAML frontmatter: {error}") from error

        if not isinstance(frontmatter, dict):
            raise SkillError(f"{skill_file}: frontmatter must be a YAML mapping")

        name = frontmatter.get("name")
        description = frontmatter.get("description")
        if not isinstance(name, str):
            raise SkillError(f"{skill_file}: frontmatter 'name' must be a string")
        if len(name) > 64:
            raise SkillError(f"{skill_file}: frontmatter 'name' exceeds 64 characters")
        if NAME_RE.fullmatch(name) is None:
            raise SkillError(
                f"{skill_file}: invalid skill name {name!r}; expected "
                "^[a-z0-9]+(-[a-z0-9]+)*$"
            )
        if not isinstance(description, str) or not description.strip():
            raise SkillError(
                f"{skill_file}: frontmatter 'description' must be a non-empty string"
            )
        if len(description) > 1024:
            raise SkillError(
                f"{skill_file}: frontmatter 'description' exceeds 1024 characters"
            )

        return name


    def discover_source(entry):
        source_path = Path(entry["path"])
        source_label = entry.get("label", "source-0")
        if not source_path.is_dir():
            raise SkillError(f"skill source {source_path} is not a directory")

        skill_files = sorted(
            (
                Path(root) / filename
                for root, directories, files in os.walk(source_path, followlinks=False)
                for filename in files
                if filename == "SKILL.md"
            ),
            key=lambda path: path.relative_to(source_path).as_posix(),
        )
        if not skill_files:
            raise SkillError(f"skill source {source_path} contains no SKILL.md files")

        discovered = []
        for skill_file in skill_files:
            relative = skill_file.parent.relative_to(source_path).as_posix()
            manifest_source = source_label if relative == "." else f"{source_label}/{relative}"
            discovered.append(
                {
                    "path": skill_file.parent,
                    "file": skill_file,
                    "origin": str(skill_file.parent),
                    "manifest_source": manifest_source,
                    "expected_name": None,
                    "configured_name": None,
                }
            )
        return discovered


    def local_skill(entry):
        skill_path = Path(entry["path"])
        skill_file = skill_path / "SKILL.md"
        if not skill_path.is_dir():
            raise SkillError(f"local skill {skill_path} is not a directory")
        if not skill_file.is_file():
            raise SkillError(f"local skill {skill_path} has no SKILL.md")
        return {
            "path": skill_path,
            "file": skill_file,
            "origin": str(skill_path),
            "manifest_source": entry.get("label", f"local:{entry['expectedName']}"),
            "expected_name": entry["expectedName"],
            "configured_name": entry["configuredName"],
        }


    def validate_symlinks(skill):
        root = skill["path"].resolve(strict=True)
        for directory, directories, files in os.walk(skill["path"], followlinks=False):
            for name in sorted(directories + files):
                link = Path(directory) / name
                if not link.is_symlink():
                    continue
                target = os.readlink(link)
                if os.path.isabs(target):
                    raise SkillError(f"{link}: absolute symlink target is unsafe: {target}")
                try:
                    resolved = link.resolve(strict=True)
                except (OSError, RuntimeError) as error:
                    raise SkillError(f"{link}: broken or cyclic symlink: {target}") from error
                try:
                    contained = os.path.commonpath((root, resolved)) == str(root)
                except ValueError:
                    contained = False
                if not contained:
                    raise SkillError(f"{link}: symlink escapes skill directory: {target}")


    def collect(spec_path, output_path):
        with open(spec_path, encoding="utf-8") as stream:
            spec = json.load(stream)

        candidates = []
        for source in spec["sources"]:
            candidates.extend(discover_source(source))
        for entry in spec["localSkills"]:
            candidates.append(local_skill(entry))

        skills = []
        by_name = {}
        for candidate in candidates:
            name = read_frontmatter(candidate["file"])
            expected_name = candidate["expected_name"]
            configured_name = candidate["configured_name"]
            if expected_name is not None and configured_name != expected_name:
                raise SkillError(
                    f"local skill {candidate['origin']}: agents.skills key "
                    f"{expected_name!r} does not match configured name {configured_name!r}"
                )
            if expected_name is not None and name != expected_name:
                raise SkillError(
                    f"local skill {candidate['origin']}: agents.skills key "
                    f"{expected_name!r} does not match frontmatter name {name!r}"
                )
            validate_symlinks(candidate)
            candidate["name"] = name
            if name in by_name:
                first = by_name[name]
                raise SkillError(
                    f"duplicate skill name {name!r}: {first['origin']} and "
                    f"{candidate['origin']}"
                )
            by_name[name] = candidate
            skills.append(candidate)

        output = Path(output_path)
        skills_output = output / "skills"
        claude_output = output / ".claude" / "skills"
        skills_output.mkdir(parents=True)
        claude_output.mkdir(parents=True)

        manifest = {"skills": []}
        for skill in sorted(skills, key=lambda item: item["name"]):
            name = skill["name"]
            destination = skills_output / name
            shutil.copytree(
                skill["path"],
                destination,
                symlinks=True,
                copy_function=shutil.copy2,
            )
            (claude_output / name).symlink_to(Path("../../skills") / name)
            manifest["skills"].append(
                {"name": name, "source": skill["manifest_source"]}
            )

        with (output / "manifest.json").open("w", encoding="utf-8") as stream:
            json.dump(manifest, stream, indent=2, sort_keys=True)
            stream.write("\n")


    if __name__ == "__main__":
        if len(sys.argv) != 3:
            print(f"usage: {sys.argv[0]} SPEC OUTPUT", file=sys.stderr)
            sys.exit(2)
        try:
            collect(sys.argv[1], sys.argv[2])
        except (OSError, SkillError, json.JSONDecodeError) as error:
            print(f"skill collector: {error}", file=sys.stderr)
            sys.exit(1)
  '';
in
{
  mkSkillSet =
    {
      name ? "agent-skills",
      pkgs,
      sources,
      localSkills ? [ ],
    }:
    let
      materializePath =
        name: path:
        if builtins.isPath path then
          builtins.path {
            inherit path name;
          }
        else
          path;
      sourceEntries = lib.imap0 (index: source: {
        label = "source-${toString index}";
        path = toString (materializePath "skill-source" source);
      }) sources;
      localEntries = map (skill: {
        expectedName = skill.expectedName or skill.name;
        configuredName = skill.configuredName or skill.name;
        label = "local:${skill.expectedName or skill.name}";
        path = toString (materializePath "local-skill" skill.path);
      }) localSkills;
      specification = pkgs.writeText "skill-specification.json" (
        builtins.toJSON {
          sources = sourceEntries;
          localSkills = localEntries;
        }
      );
      python = pkgs.python3.withPackages (packages: [ packages.pyyaml ]);
      collector = pkgs.writeTextFile {
        name = "skill-collector";
        destination = "/bin/collect-skills";
        executable = true;
        text = ''
          #!${python}/bin/python3
          ${collectorScript}
        '';
      };
    in
    pkgs.runCommand name
      {
        nativeBuildInputs = [ collector ];
        passthru = { inherit collector; };
      }
      ''
        collect-skills ${specification} "$out"
      '';
}
