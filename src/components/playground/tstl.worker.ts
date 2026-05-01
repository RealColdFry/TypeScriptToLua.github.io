import "./worker-shim";
import * as ts from "typescript";
import * as tstl from "typescript-to-lua";

const syntaxKindMap: Record<number, string> = {};
for (const [name, value] of Object.entries(tstl.SyntaxKind)) {
    if (typeof value === "number") syntaxKindMap[value] = name;
}
(self as any).postMessage({ id: -1, type: "init", syntaxKinds: syntaxKindMap });

// emitHost.readFile is sync.
const luaModules = import.meta.glob("/node_modules/typescript-to-lua/dist/lualib/**/*.lua", {
    query: "?raw",
    import: "default",
    eager: true,
}) as Record<string, string>;
const jsonModules = import.meta.glob("/node_modules/typescript-to-lua/dist/lualib/**/lualib_module_info.json", {
    query: "?raw",
    import: "default",
    eager: true,
}) as Record<string, string>;

const tsLibFiles = import.meta.glob("/node_modules/typescript/lib/lib.*.d.ts", {
    query: "?raw",
    import: "default",
    eager: true,
}) as Record<string, string>;
const libByName: Record<string, string> = {};
for (const [path, contents] of Object.entries(tsLibFiles)) {
    const name = path.replace(/^.*\/lib\//, "");
    libByName[name] = contents;
}

const fileTable = new Map<string, string>();
for (const [path, contents] of Object.entries(luaModules)) {
    const key = path.replace(/^.*\/dist\/lualib\//, "");
    fileTable.set(key, contents);
}
for (const [path, contents] of Object.entries(jsonModules)) {
    const key = path.replace(/^.*\/dist\/lualib\//, "");
    fileTable.set(key, contents);
}

const emitHost: tstl.EmitHost = {
    directoryExists: () => false,
    fileExists: () => true,
    getCurrentDirectory: () => "",
    readFile: (fileName: string) => {
        const match = fileName.match(/\/dist\/lualib\/(.+)$/) ?? fileName.match(/\/lualib\/(.+)$/);
        const key = match?.[1];
        if (key && fileTable.has(key)) return fileTable.get(key)!;
        for (const [k, v] of fileTable) if (fileName.endsWith(k)) return v;
        return "";
    },
    writeFile() {},
};

const transpiler = new tstl.Transpiler({ emitHost });

interface TranspileRequest {
    id: number;
    fileName: string;
    source: string;
    libSources: Record<string, string>;
    target: tstl.LuaTarget;
}

export interface TranspileResult {
    id: number;
    lua: string;
    sourceMap: string;
    ast: object;
    diagnostics: SimpleDiagnostic[];
}

export interface SimpleDiagnostic {
    messageText: string;
    category: number;
    code: number;
    start?: number;
    length?: number;
    source?: string;
}

function flattenDiagnostic(d: ts.Diagnostic): SimpleDiagnostic {
    return {
        messageText: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
        category: d.category,
        code: d.code,
        start: d.start,
        length: d.length,
        source: d.source,
    };
}

function compile({ fileName, source, libSources, target }: TranspileRequest) {
    const compilerOptions: tstl.CompilerOptions = {
        rootDir: "inmemory://model/",
        luaLibImport: tstl.LuaLibImportKind.Inline,
        luaTarget: target,
        sourceMap: true,
        configFilePath: "inmemory://model/tsconfig.json",
        strict: true,
        target: ts.ScriptTarget.ESNext,
        lib: ["lib.esnext.d.ts"],
        moduleResolution: ts.ModuleResolutionKind.NodeJs,
        skipLibCheck: true,
        allowNonTsExtensions: true,
        noResolve: true,
        types: [],
    } as tstl.CompilerOptions;

    const sources = new Map<string, string>();
    sources.set(fileName, source);
    for (const [name, contents] of Object.entries(libSources)) sources.set(name, contents);
    for (const [name, contents] of Object.entries(libByName)) sources.set(name, contents);

    const host: ts.CompilerHost = {
        getSourceFile: (name) => {
            const src = sources.get(name) ?? libByName[name.replace(/^.*\//, "")];
            return src !== undefined
                ? ts.createSourceFile(name, src, ts.ScriptTarget.ESNext, true)
                : undefined;
        },
        writeFile: () => {},
        getCurrentDirectory: () => "/",
        getCanonicalFileName: (f) => f,
        getNewLine: () => "\n",
        useCaseSensitiveFileNames: () => true,
        getDefaultLibFileName: () => "lib.esnext.d.ts",
        fileExists: (name) => sources.has(name) || libByName[name.replace(/^.*\//, "")] !== undefined,
        readFile: (name) => sources.get(name) ?? libByName[name.replace(/^.*\//, "")],
        directoryExists: () => true,
        getDirectories: () => [],
    };

    const program = ts.createProgram({
        rootNames: [fileName, ...Object.keys(libSources)],
        options: compilerOptions,
        host,
    });
    const sourceFile = program.getSourceFile(fileName)!;

    let ast: tstl.File | undefined;
    let lua = "";
    let sourceMap = "";
    const { diagnostics } = transpiler.emit({
        program,
        sourceFiles: [sourceFile],
        writeFile(emittedFileName, data, _bom, _onError, sourceFiles = []) {
            if (!sourceFiles.some((f) => f.fileName === sourceFile.fileName)) return;
            if (emittedFileName.endsWith(".lua")) lua = data;
            if (emittedFileName.endsWith(".lua.map")) sourceMap = data;
        },
        plugins: [
            {
                visitors: {
                    [ts.SyntaxKind.SourceFile](node, context) {
                        const [file] = context.superTransformNode(node) as [tstl.File];
                        if (node.fileName === sourceFile.fileName) ast = file;
                        return file;
                    },
                },
            },
        ],
    });

    const tsDiagnostics = [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
    ];

    return {
        ast: (ast as unknown as object) ?? {},
        lua,
        sourceMap,
        diagnostics: [...tsDiagnostics, ...diagnostics].map(flattenDiagnostic),
    };
}

self.onmessage = (event: MessageEvent<TranspileRequest>) => {
    try {
        const result = compile(event.data);
        const message: TranspileResult = { id: event.data.id, ...result };
        (self as any).postMessage(message);
    } catch (e: any) {
        const message: TranspileResult = {
            id: event.data.id,
            lua: "",
            sourceMap: "",
            ast: {},
            diagnostics: [
                {
                    messageText: `Internal error: ${e?.message ?? String(e)}\n${e?.stack ?? ""}`.slice(0, 4000),
                    category: 1,
                    code: 0,
                },
            ],
        };
        (self as any).postMessage(message);
    }
};
