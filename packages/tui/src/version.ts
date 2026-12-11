// One place for the version. Release builds stamp the target with --define (scripts/build-release.ts); a source checkout says "source".
export const VERSION = "0.12.2";
export const CODENAME = "Threaded";
export const TARGET: string = process.env.ELAKYN_BUILD_TARGET || "source";
/** major.minor, for the launch screen */
export const SHORT = VERSION.split(".").slice(0, 2).join(".");
