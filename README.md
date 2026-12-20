<div align="center">

# contextjsx

**A tiny library for typed agent context, defined once, served everywhere.**

</div>

Composable JSX for prompts. Type-safe tools and skills, defined once, used in code or served as CLI help, docs, SKILL.md and an MCP server.

## Install

```sh
bun add contextjsx    # or npm i contextjsx
```

Includes the `contextjsx` command line; `contextjsx --help` lists it.

## Parts

- **[Core](#core).** Prompts composed like UI in JSX, commands, namespaces and skills typed in code. _1.1 kB_
- **[Emit](#emit).** Export as MCP instructions, CLI help, argv parsing, Markdown docs and skill files. _4.6 kB_
- **[Serve](#serve).** Your commands and skills as an MCP server. _7.7 kB_

Sizes are gzip, each part with the parts it imports.

## Core

### Prompts

Compose prompts from components, like UI.

```tsx
import { render, Data } from 'contextjsx';

const Access = ({ mode }: { mode: 'read' | 'write' }) => (
  <access>{mode === 'write' ? 'You may edit and push.' : 'Read only.'}</access>
);

export const system = render(
  <system>
    <Access mode={access} />
    <event source="slack">
      <Data>{message}</Data>
    </event>
  </system>,
);
```

Plain JSX, no React. Use any lowercase tag for markup, capitalized names are for components.

Built-in components:

- `Data` escapes text from users or tools, so it cannot break the markup of your prompt. `<Data value={obj} />` prints an object as JSON.

Setup, two lines in tsconfig:

```json
{ "jsx": "react-jsx", "jsxImportSource": "contextjsx" }
```

Or per file, next to another JSX runtime:

```tsx
/** @jsxImportSource contextjsx */
```

### Define

Describe what your product can do, once.

```tsx
import * as z from 'zod';
import { defineApp, defineCommand, defineSkill } from 'contextjsx';

// The CLI command `dispatch` and the MCP tool `dispatch`.
const dispatch = defineCommand({
  name: 'dispatch',
  description: 'Dispatch a task',
  // The schema of the command's arguments and the tool's input.
  args: { prompt: z.string().describe('what to do') },
  // `read` becomes readOnlyHint.
  access: 'write',
  run: async ({ prompt }) => start(prompt),
});

const review = defineSkill({
  name: 'review',
  description: 'Review a change before merging',
  body: <>Read the diff, run the tests, list what would break.</>,
});

// One root: commands for the CLI, instructions and skills for models.
export const app = defineApp({
  name: 'app',
  description: 'Delegate coding tasks',
  commands: [dispatch],
  skills: [review],
  instructions: 'Start work with dispatch, then read results.',
});
```

`defineNamespace` groups commands and skills under a word (`task dispatch`, tool `task/dispatch`) and nests. A skill can also be a markdown file: `defineSkill({ file })`, its frontmatter giving name and description. `mcp: false` keeps a command off MCP; `mcp: { annotations }` states its own tool hints, such as `destructiveHint: false`.

## Emit

Generate the text your users and agents read, from that definition.

```sh
contextjsx emit ./app.ts --all --out .
```

Or in code:

```ts
import {
  instructions,
  cli,
  parse,
  run,
  markdown,
  skills,
} from 'contextjsx/emit';

// What your MCP server tells the model: your text, then its tools and skills.
const text = instructions(app);

// Help text for `dispatch --help`.
const help = cli(app, dispatch);

// Typed args from argv; throws ParseError naming the bad arg.
const { prompt } = parse(dispatch, ['--prompt', 'fix the build']);

// index.md plus a page per namespace.
markdown(app, { outDir: './docs' });

// One SKILL.md per skill.
skills(app, { outDir: './skills' });
```

Without `outDir`, `markdown` and `skills` return the files as strings instead of writing them.

One call can be your whole CLI: help, parsing, the command, its output. The `contextjsx` bin is this line; its reference is [docs/cli.md](docs/cli.md).

```ts
process.exitCode = await run(app, process.argv.slice(2));
```

## Serve

Expose your commands and skills to other people's agents over MCP.

```sh
contextjsx serve ./app.ts
```

Or in code:

```ts
import { serve } from 'contextjsx/serve';

// The agent spawns you.
await serve(app, 'stdio');

// Or the agent connects to you.
const { url, token } = await serve(app, { http: {} });
```

Or mount it in your own server, behind your own sign-in:

```ts
import { handler } from 'contextjsx/serve';

const mcp = handler(app);

export async function POST(request: Request) {
  const user = await authenticate(request);
  if (!user) return new Response(null, { status: 401 });
  return mcp(request, { authInfo: user });
}
```

`handler` speaks MCP only. Checking the token and the `Origin` header, the `401` and `403` answers and the OAuth metadata stay in your route; what you pass as `authInfo` reaches every command as `ctx.authInfo`.

Each command becomes a tool, `dispatch` or `task/dispatch`; your instructions and skills come along, loaded by the agent when it needs them. The app's `description`, and its optional `title`, `version`, `websiteUrl` and `icons`, are the server's `serverInfo`; `instructions` say how to use it.

## Develop

One command runs everything.

```sh
bun run gate    # build, tsc, lint, tests, benchmark
```

<p align="center">Licensed under MIT with ❤️</p>
