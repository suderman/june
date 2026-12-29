{
  description = "June, a personal assistant on Pi Durable";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = {
    self,
    nixpkgs,
  }: let
    systems = ["x86_64-linux" "aarch64-linux"];
    forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
  in {
    packages = forAll (pkgs:
      {
        default = pkgs.callPackage ./nix/package.nix {};
        # The desktop client, a Quickshell config with its own Qt modules and fonts.
        desktop = pkgs.callPackage ./nix/desktop.nix {};
        # june-art: finishes generated art into an avatar set outside the repository.
        art = pkgs.callPackage ./nix/art.nix {};
        # june-speech-cleanup: takes the noise out of kit's synthesized replies.
        speech-cleanup = pkgs.callPackage ./nix/speech-cleanup.nix {};
        # june-pocket-voice: speaks June's replies on the computer that plays them.
        pocket-voice = pkgs.callPackage ./nix/pocket-voice.nix {};
        # june-hearing: the desktop's microphone, and its words.
        hearing = pkgs.callPackage ./nix/hearing.nix {};
      }
      # The Android assistant. The SDK's build tools are x86_64 binaries, and its licence is accepted only for this build.
      // nixpkgs.lib.optionalAttrs (pkgs.stdenv.hostPlatform.system == "x86_64-linux") {
        android = let
          androidPkgs = import nixpkgs {
            system = "x86_64-linux";
            config = {
              allowUnfree = true;
              android_sdk.accept_license = true;
            };
          };
        in
          androidPkgs.callPackage ./android {};
      });

    apps.x86_64-linux.android-install = {
      type = "app";
      program = "${self.packages.x86_64-linux.android.install}/bin/june-android-install";
    };
    apps.x86_64-linux.android-voice = {
      type = "app";
      program = "${self.packages.x86_64-linux.android.voice}/bin/june-android-voice";
    };

    apps.x86_64-linux.android-hearing = {
      type = "app";
      program = "${self.packages.x86_64-linux.android.hearing}/bin/june-android-hearing";
    };

    # programs.june for Home Manager: the client, the daemon service, and the Org dispatcher.
    homeModules.default = import ./nix/home self;

    checks = forAll (pkgs: {
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default.tests;
    });

    devShells = forAll (pkgs: {
      default = pkgs.mkShell {
        packages = [pkgs.nodejs_22 pkgs.ripgrep pkgs.imagemagick pkgs.poppler-utils];
        ICU_TIMEZONE_FILES_DIR = self.packages.${pkgs.stdenv.hostPlatform.system}.default.timezoneData;
      };
    });
  };
}
