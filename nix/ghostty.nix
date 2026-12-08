# libghostty-vt's sources and the Zig that builds them, shared by both embedded terminals: the phone's
# (android/terminal.nix) and the desktop's (nix/terminal.nix). See "Embedded terminal" in docs/interfaces.org.
#
# libghostty-vt 1.0.1 needs Zig 0.17.0, which nixpkgs does not have yet: the release's own static build, by hash.
# Ghostty's deps/packages.nix fetches the Zig packages it needs, so the build runs offline.
{
  stdenv,
  fetchurl,
  fetchFromGitHub,
  callPackage,
}: rec {
  version = "1.0.1";
  src = fetchFromGitHub {
    owner = "ghostty-org";
    repo = "ghostty";
    rev = "vt-${version}"; # 108cacb17ed8990840cd14abfce43d8ed8503ca1
    hash = "sha256-3XBFm8yq25P9eCdjLWwVwZ0tedWCN39U1FbjYD8C+w4=";
  };
  zig = stdenv.mkDerivation {
    pname = "zig-bin";
    version = "0.17.0";
    src = fetchurl {
      url = "https://ziglang.org/download/0.17.0/zig-x86_64-linux-0.17.0.tar.xz";
      hash = "sha256-HL6d+fJ+a3jRTMvKQ7ZwOkBO957xxGPekB1/CI1OICY=";
    };
    dontConfigure = true;
    dontBuild = true;
    dontFixup = true;
    # Zig finds its standard library beside its own binary.
    installPhase = ''
      mkdir -p $out/bin
      cp -r . $out/zig
      ln -s $out/zig/zig $out/bin/zig
    '';
  };
  deps = callPackage "${src}/deps/packages.nix" {zig_0_17 = zig;};
}
