// Side-effect import; must run before tstl/typescript modules evaluate.
const g = globalThis as unknown as {
    process?: {
        version?: string;
        versions?: { node: string };
        cwd?: () => string;
        platform?: string;
        env?: Record<string, string | undefined>;
        argv?: string[];
    };
};
g.process = {
    ...(g.process ?? {}),
    version: "v20.0.0",
    versions: { node: "20.0.0" },
    cwd: () => "/",
    platform: "browser",
    env: {},
    argv: ["node"],
};
