{ lib }:
let
  inherit (lib.filesystem) listFilesRecursive;
in
{
  findFilesRecursiveByName =
    name: path: builtins.filter (file: builtins.baseNameOf file == name) (listFilesRecursive path);

  # Frontmatter is intentionally not parsed during evaluation. Directory names
  # provide stable module keys; mkSkillSet performs canonical YAML validation at
  # build time without IFD.
  mkSkillsFromDirectory =
    skillsDir:
    lib.foldl'
      (
        skills: skillFile:
        let
          skillPath = builtins.dirOf skillFile;
          name = builtins.baseNameOf skillPath;
        in
        if builtins.hasAttr name skills then
          throw "Duplicate skill directory name `${name}`: `${toString skills.${name}.path}` and `${toString skillPath}`"
        else
          skills
          // {
            ${name} = {
              inherit name;
              description = null;
              path = skillPath;
            };
          }
      )
      { }
      (builtins.filter (file: builtins.baseNameOf file == "SKILL.md") (listFilesRecursive skillsDir));
}
