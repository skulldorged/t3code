/// <reference types="node" />

interface BuildOptions {
  readonly transform?: { readonly define?: Readonly<Record<string, string>> };
}

/** Fork: compiles the relay named by the build environment into `src/cloud/config.ts`. */
export default function connectConfig() {
  return {
    name: "t3-connect-config",
    options(options: BuildOptions) {
      return {
        ...options,
        transform: {
          ...options.transform,
          define: {
            ...options.transform?.define,
            __T3_RELAY_URL__: JSON.stringify(process.env.T3CODE_RELAY_URL ?? ""),
            __T3_CONNECT_AUTH_MODE__: JSON.stringify(process.env.T3CODE_CONNECT_AUTH_MODE ?? ""),
          },
        },
      };
    },
  };
}
