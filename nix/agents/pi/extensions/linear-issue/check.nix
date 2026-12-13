{
  pkgs,
  pi,
  linearIssue,
  bundledExtensions,
}:
pkgs.runCommand "check-pi-linear-issue"
  {
    nativeBuildInputs = [ pkgs.nodejs ];
    PI_TEST_BINARY = pkgs.lib.getExe pi;
    PI_TEST_BUNDLED = pkgs.lib.concatStringsSep ":" bundledExtensions;
  }
  ''
    node --test --test-concurrency=1 ${linearIssue}/tests/*.test.ts
    touch "$out"
  ''
