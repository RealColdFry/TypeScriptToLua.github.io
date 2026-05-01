import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { JSONTree } from "react-json-tree";
import MonacoEditor, { type BeforeMount, type OnChange, type OnMount } from "@monaco-editor/react";
import tstlPackageJson from "typescript-to-lua/package.json";
import tsPackageJson from "typescript/package.json";
import { LuaTarget } from "./lua-target";

import { getInitialCode, updateCodeHistory } from "./code";
import { type ConsoleMessage, executeLua } from "./execute";
import { monaco, useMonacoTheme } from "./monaco";
import styles from "./styles.module.css";
import { jsonTreeTheme } from "./themes";
import type { TranspileResult, SimpleDiagnostic } from "./tstl.worker";
import TstlWorker from "./tstl.worker?worker";

import luaTypesCoreCoroutine from "lua-types/core/coroutine.d.ts?raw";
import luaTypesCoreGlobal from "lua-types/core/global.d.ts?raw";
import luaTypesCoreMath from "lua-types/core/math.d.ts?raw";
import luaTypesCoreMetatable from "lua-types/core/metatable.d.ts?raw";
import luaTypesCoreString from "lua-types/core/string.d.ts?raw";
import luaTypesCoreTable from "lua-types/core/table.d.ts?raw";
import luaTypes52Plus from "lua-types/special/5.2-plus.d.ts?raw";
import luaTypes52PlusOrJit from "lua-types/special/5.2-plus-or-jit.d.ts?raw";
import luaTypes53Plus from "lua-types/special/5.3-plus.d.ts?raw";
import luaTypes54Pre from "lua-types/special/5.4-pre.d.ts?raw";
import langExt from "@typescript-to-lua/language-extensions/index.d.ts?raw";
import consoleDts from "./console.d.ts?raw";

const extraLibs: Array<[string, string]> = [
    ["language-extensions.d.ts", langExt],
    ["lua-types-coroutine.d.ts", luaTypesCoreCoroutine],
    ["lua-types-global.d.ts", luaTypesCoreGlobal],
    ["lua-types-math.d.ts", luaTypesCoreMath],
    ["lua-types-metatable.d.ts", luaTypesCoreMetatable],
    ["lua-types-string.d.ts", luaTypesCoreString],
    ["lua-types-table.d.ts", luaTypesCoreTable],
    ["lua-types-5.2-plus.d.ts", luaTypes52Plus],
    ["lua-types-5.2-plus-or-jit.d.ts", luaTypes52PlusOrJit],
    ["lua-types-5.3-plus.d.ts", luaTypes53Plus],
    ["lua-types-5.4-pre.d.ts", luaTypes54Pre],
    ["lua-console.d.ts", consoleDts],
];

const libSources: Record<string, string> = Object.fromEntries(
    extraLibs.map(([name, contents]) => [`inmemory://model/${name}`, contents]),
);

function debounce<TArgs extends unknown[]>(callback: (...args: TArgs) => void, ms: number) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    return (...args: TArgs) => {
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(() => callback(...args), ms);
    };
}

enum PanelKind {
    Input,
    Output,
}

const commonMonacoOptions: monaco.editor.IEditorConstructionOptions = {
    minimap: { enabled: false },
    automaticLayout: true,
    scrollbar: { useShadows: false },
    fixedOverflowWidgets: true,
};

interface EditorState {
    source: string;
    target: LuaTarget;
    lua: string;
    sourceMap: string;
    ast: object;
    results: ConsoleMessage[];
}

interface PlaygroundContextValue extends EditorState {
    activePanel: PanelKind;
    setActivePanel: (p: PanelKind) => void;
    setTarget: (t: LuaTarget) => void;
    requestTranspile: (source: string, target: LuaTarget) => void;
    syntaxKinds: Record<number, string>;
}

const PlaygroundContext = React.createContext<PlaygroundContextValue>(null!);

function diagnosticToMarker(d: SimpleDiagnostic, model: monaco.editor.ITextModel): monaco.editor.IMarkerData {
    const start = d.start ?? 0;
    const length = d.length ?? 1;
    const startPos = model.getPositionAt(start);
    const endPos = model.getPositionAt(start + length);
    const severity =
        d.category === 1
            ? monaco.MarkerSeverity.Error
            : d.category === 0
              ? monaco.MarkerSeverity.Warning
              : monaco.MarkerSeverity.Info;
    return {
        startLineNumber: startPos.lineNumber,
        startColumn: startPos.column,
        endLineNumber: endPos.lineNumber,
        endColumn: endPos.column,
        message: d.messageText,
        severity,
        source: d.source ?? "tstl",
    };
}

function PlaygroundProvider({ children }: { children: React.ReactNode }) {
    const [initialSource, initialTarget] = useMemo(() => getInitialCode(), []);
    const [state, setState] = useState<EditorState>({
        source: initialSource,
        target: initialTarget,
        lua: "",
        ast: {},
        sourceMap: "",
        results: [],
    });
    const [activePanel, setActivePanel] = useState<PanelKind>(PanelKind.Input);
    const [syntaxKinds, setSyntaxKinds] = useState<Record<number, string>>({});
    const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
    const workerRef = useRef<Worker | null>(null);
    const requestIdRef = useRef(0);

    useEffect(() => {
        const w = new TstlWorker();
        const onInit = (event: MessageEvent<{ id: number; type?: string; syntaxKinds?: Record<number, string> }>) => {
            if (event.data?.type === "init" && event.data.syntaxKinds) {
                setSyntaxKinds(event.data.syntaxKinds);
            }
        };
        w.addEventListener("message", onInit);
        workerRef.current = w;
        return () => {
            w.removeEventListener("message", onInit);
            w.terminate();
        };
    }, []);

    const requestTranspile = useCallback((source: string, target: LuaTarget) => {
        const worker = workerRef.current;
        if (!worker) return;
        const id = ++requestIdRef.current;
        const onMessage = async (event: MessageEvent<TranspileResult & { type?: string }>) => {
            if (event.data?.type === "init") return;
            if (event.data.id !== id) return;
            worker.removeEventListener("message", onMessage);
            const { lua, sourceMap, ast, diagnostics } = event.data;

            const model = editorRef.current?.getModel();
            if (model) {
                monaco.editor.setModelMarkers(
                    model,
                    "tstl",
                    diagnostics.filter((d) => d.start !== undefined).map((d) => diagnosticToMarker(d, model)),
                );
            }

            setState({ source, target, lua, ast, sourceMap, results: [] });
            updateCodeHistory(source, target);

            const results = await executeLua(lua);
            if (target !== LuaTarget.Lua54) {
                results.unshift({
                    method: "warning",
                    data: ["Web execution expects Lua 5.4 and might not work for other targets"],
                });
            }
            setState((prev) => (prev.source === source && prev.target === target ? { ...prev, results } : prev));
        };
        worker.addEventListener("message", onMessage);
        worker.postMessage({
            id,
            fileName: "inmemory://model/main.ts",
            source,
            libSources,
            target,
        });
    }, []);

    const setTarget = useCallback(
        (t: LuaTarget) => {
            setState((s) => ({ ...s, target: t }));
            const editor = editorRef.current;
            const code = editor?.getModel()?.getValue() ?? state.source;
            requestTranspile(code, t);
        },
        [requestTranspile, state.source],
    );

    return (
        <PlaygroundContext.Provider
            value={{
                ...state,
                activePanel,
                setActivePanel,
                setTarget,
                requestTranspile,
                syntaxKinds,
            }}
        >
            <PlaygroundContextEditorRef.Provider value={editorRef}>{children}</PlaygroundContextEditorRef.Provider>
        </PlaygroundContext.Provider>
    );
}

const PlaygroundContextEditorRef = React.createContext<React.MutableRefObject<monaco.editor.IStandaloneCodeEditor | null>>(
    null!,
);

function InputPane() {
    const theme = useMonacoTheme();
    const { target, requestTranspile, activePanel } = useContext(PlaygroundContext);
    const editorRef = useContext(PlaygroundContextEditorRef);
    const [initialCode] = useMemo(() => getInitialCode(), []);
    const targetRef = useRef(target);
    targetRef.current = target;

    const onMount: OnMount = (editor) => {
        editorRef.current = editor;
        const model = editor.getModel();
        if (model) requestTranspile(model.getValue(), targetRef.current);
    };

    const onChange: OnChange = useMemo(
        () =>
            debounce((newValue) => {
                requestTranspile(newValue ?? "", targetRef.current);
            }, 250),
        [requestTranspile],
    );

    const beforeMount: BeforeMount = (m) => {
        m.languages.typescript.typescriptDefaults.setCompilerOptions({
            ...m.languages.typescript.typescriptDefaults.getCompilerOptions(),
            target: m.languages.typescript.ScriptTarget.ESNext,
            strict: true,
            allowNonTsExtensions: true,
        });

        for (const [name, contents] of extraLibs) {
            m.languages.typescript.typescriptDefaults.addExtraLib(contents, `file:///${name}`);
        }
    };

    return (
        <div className={[styles.contentPane, activePanel !== PanelKind.Input && styles.contentPaneHiddenMobile].filter(Boolean).join(" ")}>
            <MonacoEditor
                theme={theme}
                language="typescript"
                defaultValue={initialCode}
                options={commonMonacoOptions}
                beforeMount={beforeMount}
                onMount={onMount}
                onChange={onChange}
            />
        </div>
    );
}

function LuaAST({ ast }: { ast: object }) {
    const isDark = useMonacoTheme() === "vs-dark";
    const { syntaxKinds } = useContext(PlaygroundContext);
    return (
        <JSONTree
            data={ast}
            hideRoot
            theme={jsonTreeTheme}
            invertTheme={!isDark}
            valueRenderer={(raw, value, lastKey) => {
                if (lastKey === "kind") return <em>{syntaxKinds[value as number] ?? String(value)}</em>;
                return <em>{String(raw)}</em>;
            }}
        />
    );
}

function consoleOutputRowClass(data: ConsoleMessage) {
    let rowClass = styles.luaOutputTerminalRow;
    if (data.method === "error") rowClass += " " + styles.luaOutputTerminalError;
    if (data.method === "warning") rowClass += " " + styles.luaOutputTerminalWarning;
    return rowClass;
}

function formatLuaOutputData(data: unknown): string {
    return data?.toString() ?? "";
}

function LuaOutput() {
    const { results } = useContext(PlaygroundContext);
    return (
        <div className={styles.luaOutput}>
            <div className={styles.luaOutputLineNumbers}>{">_"}</div>
            <div className={styles.luaOutputTerminal}>
                {results.map((r, i) => (
                    <div className={consoleOutputRowClass(r)} key={i}>
                        {r.data.map(formatLuaOutputData).join("\t")}
                    </div>
                ))}
            </div>
        </div>
    );
}

function OutputPane() {
    const theme = useMonacoTheme();
    const { source, lua, sourceMap, ast, activePanel } = useContext(PlaygroundContext);
    const [isAstView, setAstView] = useState(false);
    const toggleAstView = useCallback(() => setAstView((x) => !x), []);
    const sourceMapUrl = useMemo(() => {
        const inputs = [lua, sourceMap, source].map((s) => btoa(s.replace(/[^\x00-\x7F]/g, "?"))).join(",");
        return `https://sokra.github.io/source-map-visualization#base64,${inputs}`;
    }, [lua, sourceMap, source]);

    return (
        <div className={[styles.contentPane, activePanel !== PanelKind.Output && styles.contentPaneHiddenMobile].filter(Boolean).join(" ")}>
            <div className={styles.outputEditor}>
                <div style={{ height: "100%", display: isAstView ? "none" : "block" }}>
                    <MonacoEditor
                        theme={theme}
                        language="lua"
                        defaultValue="starting transpiler..."
                        value={lua}
                        options={{
                            ...commonMonacoOptions,
                            scrollBeyondLastLine: false,
                            scrollBeyondLastColumn: 15,
                            readOnly: true,
                        }}
                    />
                </div>
                <div style={{ height: "100%", overflow: "auto", display: isAstView ? "block" : "none" }}>
                    <LuaAST ast={ast} />
                </div>
                <div className={styles.outputControls}>
                    <button className={[styles.button, !isAstView && styles.buttonActive].filter(Boolean).join(" ")} onClick={toggleAstView}>
                        {isAstView ? "Text" : "Lua AST"}
                    </button>
                    <a className={styles.button} href={sourceMapUrl} target="_blank" rel="noopener">
                        Source Map
                    </a>
                </div>
            </div>
            <LuaOutput />
        </div>
    );
}

function PlaygroundNavbar() {
    const tstlLink = "https://github.com/TypeScriptToLua/TypeScriptToLua/blob/master/CHANGELOG.md";
    const tsMajor = tsPackageJson.version?.split(".")[0];
    const tsMinor = tsPackageJson.version?.split(".")[1];
    const tsLink = `https://www.typescriptlang.org/docs/handbook/release-notes/typescript-${tsMajor}-${tsMinor}.html`;
    const { activePanel, setActivePanel, target, setTarget } = useContext(PlaygroundContext);

    return (
        <nav className={styles.navbar}>
            <div className={styles.navbarVersions}>
                TSTL{" "}
                <a href={tstlLink} target="_blank" rel="noopener">
                    <b>v{tstlPackageJson.version}</b>
                </a>
                <br />
                &nbsp;&nbsp;TS{" "}
                <a href={tsLink} target="_blank" rel="noopener">
                    <b>v{tsPackageJson.version}</b>
                </a>
            </div>
            <div className={styles.playgroundTarget}>
                Lua target:{" "}
                <select value={target} onChange={(e) => setTarget(e.target.value as LuaTarget)}>
                    <option value={LuaTarget.Lua50}>5.0</option>
                    <option value={LuaTarget.Lua51}>5.1</option>
                    <option value={LuaTarget.Lua52}>5.2</option>
                    <option value={LuaTarget.Lua53}>5.3</option>
                    <option value={LuaTarget.Lua54}>5.4</option>
                    <option value={LuaTarget.LuaJIT}>JIT</option>
                    <option value={LuaTarget.Luau}>Luau</option>
                    <option value={LuaTarget.Universal}>Universal</option>
                </select>
            </div>
            <div className={styles.navBarPanelSelection}>
                <button
                    className={[styles.button, activePanel === PanelKind.Input && styles.buttonActive].filter(Boolean).join(" ")}
                    onClick={() => setActivePanel(PanelKind.Input)}
                >
                    TS Input
                </button>
                <button
                    className={[styles.button, activePanel === PanelKind.Output && styles.buttonActive].filter(Boolean).join(" ")}
                    onClick={() => setActivePanel(PanelKind.Output)}
                >
                    Lua Output
                </button>
            </div>
        </nav>
    );
}

export default function Playground() {
    return (
        <div className={styles.root}>
            <PlaygroundProvider>
                <PlaygroundNavbar />
                <div className={styles.content}>
                    <InputPane />
                    <OutputPane />
                </div>
            </PlaygroundProvider>
        </div>
    );
}
