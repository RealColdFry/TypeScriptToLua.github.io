// Avoid importing tstl on the main thread.
export const LuaTarget = {
    Universal: "universal",
    Lua50: "5.0",
    Lua51: "5.1",
    Lua52: "5.2",
    Lua53: "5.3",
    Lua54: "5.4",
    LuaJIT: "JIT",
    Luau: "Luau",
} as const;

export type LuaTarget = (typeof LuaTarget)[keyof typeof LuaTarget];
