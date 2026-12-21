export declare const TOKEN: string;
export declare function inlineScriptHashes(html: string): string[];
export declare function applyHashes(html: string): string;
export declare function cspTemplate(html: string): string | null;
export declare function headerCsp(template: string, hashes: string[]): string;
export declare const SECURITY_HEADERS: [string, string][];
export declare function buildHeadersFile(policy: string): string;
