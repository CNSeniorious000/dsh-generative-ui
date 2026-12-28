/**
 * The shared modules the Web host makes available to the client factory.
 *
 * One list, two consumers that must agree: `build.ts` externalizes exactly these, and
 * `smoke.ts` answers `require()` for exactly these and throws on anything else. Kept apart they
 * were identical by luck — a module externalized but not answered is a blank app, and one
 * answered but not externalized is a second React, which is the singleton bug this project
 * already has a whole section about.
 *
 * No `scheduler`, no `react-dom/server` — both get bundled.
 *
 * All 11 resolved through the factory's require in Chromium on DSH 0.2.2-rc.5, 0.3.0-rc.1
 * and 0.4.0-rc.1. Since 0.3 the shell and client plugins supply them together (CLAUDE.md §2.1).
 */
export const PLATFORM_MODULES = ["react", "react/jsx-runtime", "react-dom", "react-dom/client", "@deepseek-ai/cordis", "zod", "@tanstack/react-virtual", "@deepseek-ai/dsh-client-store", "@deepseek-ai/dsh-client-ui-slots", "@deepseek-ai/dsh-client-ui-primitives", "@deepseek-ai/dsh-client-ui-dockkit"];
