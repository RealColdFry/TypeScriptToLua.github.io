// @ts-check
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import react from "@astrojs/react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import stdLibBrowserPkg from "node-stdlib-browser";
import nodeStdLibEsbuildPlugin from "node-stdlib-browser/helpers/esbuild/plugin";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// path-browserify's `win32` is null; tstl reads `path.win32.normalize`.
const stdLibBrowser = {
    ...stdLibBrowserPkg,
    path: path.join(__dirname, "src/path-browser-shim.cjs"),
};

// https://astro.build/config
export default defineConfig({
    site: "https://typescripttolua.github.io",
    vite: {
        worker: {
            format: "es",
            plugins: () => [
                nodePolyfills({
                    include: ["path", "buffer", "stream", "zlib", "process", "util", "os", "fs"],
                    globals: { Buffer: true, global: true, process: true },
                }),
            ],
        },
        environments: {
            client: {
                resolve: {
                    alias: {
                        path: "path-browserify",
                        stream: "stream-browserify",
                    },
                },
                define: {
                    "process.env": "({})",
                    "process.platform": '"browser"',
                    global: "globalThis",
                },
            },
        },
        optimizeDeps: {
            include: ["typescript-to-lua", "typescript", "fengari-web"],
            esbuildOptions: {
                define: {
                    global: "globalThis",
                    __dirname: '"/"',
                    __filename: '"/index.js"',
                },
                plugins: [nodeStdLibEsbuildPlugin(stdLibBrowser)],
            },
        },
        build: { chunkSizeWarningLimit: 8000 },
    },
    integrations: [
        react(),
        starlight({
            title: "TypeScriptToLua",
            logo: { src: "./src/assets/logo.png" },
            favicon: "/images/favicon.ico",
            components: {
                SiteTitle: "./src/components/starlight/SiteTitle.astro",
            },
            social: [
                {
                    icon: "github",
                    label: "GitHub",
                    href: "https://github.com/TypeScriptToLua/TypeScriptToLua",
                },
                {
                    icon: "discord",
                    label: "Discord",
                    href: "https://discord.gg/BWAq58Y",
                },
            ],
            editLink: {
                baseUrl: "https://github.com/TypeScriptToLua/TypeScriptToLua.github.io/edit/source/",
            },
            sidebar: [
                {
                    label: "Basic",
                    items: [
                        { label: "Getting Started", slug: "getting-started" },
                        { label: "Configuration", slug: "configuration" },
                        { label: "Caveats", slug: "caveats" },
                        { label: "The Self Parameter", slug: "the-self-parameter" },
                        { label: "Writing Declarations", slug: "advanced/writing-declarations" },
                        { label: "Assigning Global Variables", slug: "assigning-global-variables" },
                        { label: "External Code", slug: "external-code" },
                        { label: "Publishing Modules", slug: "publishing-modules" },
                        { label: "Editor Support", slug: "editor-support" },
                    ],
                },
                {
                    label: "Advanced",
                    items: [
                        { label: "Language Extensions", slug: "advanced/language-extensions" },
                        { label: "JSON Modules", slug: "json-modules" },
                        { label: "JSX", slug: "jsx" },
                        { label: "Compiler Annotations", slug: "advanced/compiler-annotations" },
                    ],
                },
                {
                    label: "API",
                    items: [
                        { label: "Overview", slug: "api/overview" },
                        { label: "Plugins", slug: "api/plugins" },
                        { label: "Printer", slug: "api/printer" },
                    ],
                },
            ],
        }),
    ],
});
