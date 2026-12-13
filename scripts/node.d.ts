// Just enough of Node's types for the scripts that read arguments and files (no @types/node here).
declare const process: {argv: string[], env: Record<string, string | undefined>};
declare module 'node:fs' {
    export function readFileSync(path: string, encoding: 'utf8'): string;
    export function writeFileSync(path: string, data: string): void;
    export function existsSync(path: string): boolean;
    export function readdirSync(path: string): string[];
}
