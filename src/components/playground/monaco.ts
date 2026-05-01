import { useEffect, useState } from "react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/editor/edcore.main";
import "monaco-editor/esm/vs/basic-languages/lua/lua.contribution";
import "monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution";
import "monaco-editor/esm/vs/language/typescript/monaco.contribution";

import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import TsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

export { monaco };

(globalThis as { MonacoEnvironment?: typeof MonacoEnvironment }).MonacoEnvironment = {
    getWorker(_workerId, label) {
        if (label === "typescript" || label === "javascript") return new TsWorker();
        return new EditorWorker();
    },
};

function readStarlightTheme(): "dark" | "light" {
    if (typeof document === "undefined") return "dark";
    const t = document.documentElement.getAttribute("data-theme");
    if (t === "light" || t === "dark") return t;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function useMonacoTheme(): "vs" | "vs-dark" {
    const [theme, setTheme] = useState<"dark" | "light">(() => readStarlightTheme());

    useEffect(() => {
        const update = () => setTheme(readStarlightTheme());
        const observer = new MutationObserver(update);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
        const media = window.matchMedia("(prefers-color-scheme: dark)");
        media.addEventListener("change", update);
        return () => {
            observer.disconnect();
            media.removeEventListener("change", update);
        };
    }, []);

    return theme === "dark" ? "vs-dark" : "vs";
}
