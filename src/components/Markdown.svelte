<!--
  Shared markdown renderer. No {@html}: every token becomes a fixed element with
  text content. Links and images never navigate or load; the address is printed.
-->
<script lang="ts">
  import { decodeEntities, linkNote, MAX_DEPTH, parseMarkdown, type Token } from "../lib/markdown";
  import type { Tokens } from "marked";

  let { text }: { text: string } = $props();
  const tokens = $derived(parseMarkdown(text));
</script>

<div class="md">{@render blocks(tokens, 0)}</div>

{#snippet blocks(list: Token[], depth: number)}
  {#each list as token}
    {@render block(token, depth)}
  {/each}
{/snippet}

{#snippet block(token: Token, depth: number)}
  {#if depth > MAX_DEPTH}
    <p class="raw">{token.raw}</p>
  {:else if token.type === "paragraph"}
    <p>{@render inline((token as Tokens.Paragraph).tokens, depth)}</p>
  {:else if token.type === "heading"}
    <svelte:element this={`h${Math.min(6, (token as Tokens.Heading).depth + 1)}`}>
      {@render inline((token as Tokens.Heading).tokens, depth)}
    </svelte:element>
  {:else if token.type === "code"}
    <pre><code>{(token as Tokens.Code).text}</code></pre>
  {:else if token.type === "blockquote"}
    <blockquote>{@render blocks((token as Tokens.Blockquote).tokens, depth + 1)}</blockquote>
  {:else if token.type === "list"}
    {@const list = token as Tokens.List}
    <svelte:element this={list.ordered ? "ol" : "ul"} start={list.ordered && list.start !== "" ? list.start : undefined}>
      {#each list.items as item}
        <li class:task={item.task}>{@render blocks(item.tokens, depth + 1)}</li>
      {/each}
    </svelte:element>
  {:else if token.type === "table"}
    {@const table = token as Tokens.Table}
    <div class="wide">
      <table>
        <thead>
          <tr>{#each table.header as cell}<th style:text-align={cell.align}>{@render inline(cell.tokens, depth)}</th>{/each}</tr>
        </thead>
        <tbody>
          {#each table.rows as row}
            <tr>{#each row as cell}<td style:text-align={cell.align}>{@render inline(cell.tokens, depth)}</td>{/each}</tr>
          {/each}
        </tbody>
      </table>
    </div>
  {:else if token.type === "hr"}
    <hr />
  {:else if token.type === "checkbox"}
    <span class="box">{(token as Tokens.Checkbox).checked ? "☑" : "☐"} </span>
  {:else if token.type === "text"}
    <!-- A tight list item: inline content with no paragraph around it. -->
    {@const line = token as Tokens.Text}
    {#if line.tokens}{@render inline(line.tokens, depth)}{:else}{decodeEntities(line.text)}{/if}
  {:else if token.type !== "space" && token.type !== "def"}
    <!-- HTML and anything unknown is shown as the text it is. -->
    <p class="raw">{token.raw}</p>
  {/if}
{/snippet}

{#snippet inline(list: Token[] | undefined, depth: number)}{#each list ?? [] as token}{@render span(token, depth)}{/each}{/snippet}

{#snippet span(token: Token, depth: number)}{#if depth > MAX_DEPTH}{token.raw}{:else if token.type === "strong"}<strong>{@render inline((token as Tokens.Strong).tokens, depth + 1)}</strong>{:else if token.type === "em"}<em>{@render inline((token as Tokens.Em).tokens, depth + 1)}</em>{:else if token.type === "del"}<del>{@render inline((token as Tokens.Del).tokens, depth + 1)}</del>{:else if token.type === "codespan"}<code>{(token as Tokens.Codespan).text}</code>{:else if token.type === "br"}<br />{:else if token.type === "link"}{@const link = token as Tokens.Link}<span class="link" title={link.href}>{@render inline(link.tokens, depth + 1)}</span>{#if linkNote(link.href, link.text)}<span class="href">{` (${link.href})`}</span>{/if}{:else if token.type === "image"}{@const image = token as Tokens.Image}<span class="href">[image: {image.text || "no description"}] ({image.href})</span>{:else if token.type === "escape"}{(token as Tokens.Escape).text}{:else if token.type === "checkbox"}<span class="box">{(token as Tokens.Checkbox).checked ? "☑" : "☐"} </span>{:else if token.type === "text"}{@const part = token as Tokens.Text}{#if part.tokens}{@render inline(part.tokens, depth + 1)}{:else}{decodeEntities(part.text)}{/if}{:else}{token.raw}{/if}{/snippet}

<style>
  .md { overflow-wrap: anywhere; }
  .md :global(> :first-child) { margin-top: 0; }
  .md :global(> :last-child) { margin-bottom: 0; }
  p, ul, ol, blockquote, pre, .wide { margin: 0 0 12px; }
  .raw { white-space: pre-wrap; }
  ul, ol { padding-left: 24px; }
  li { margin: 0 0 4px; }
  li :global(> ul), li :global(> ol), li :global(> p) { margin-bottom: 4px; }
  li.task { list-style: none; }
  .md :global(h2), .md :global(h3), .md :global(h4), .md :global(h5), .md :global(h6) {
    margin: 16px 0 8px; font-size: 15px; font-weight: 650; line-height: 24px;
  }
  .md :global(h2) { font-size: 20px; font-weight: 525; line-height: 26px; }
  strong { font-weight: 650; }
  code { font-family: var(--font-mono); font-size: 0.87em; background: var(--pane); border-radius: 4px; padding: 1px 4px; }
  pre {
    padding: 10px 12px; overflow: auto; white-space: pre;
    background: var(--pane); border: 1px solid var(--border); border-radius: var(--radius-control);
  }
  pre code { display: block; background: none; padding: 0; font-size: 12px; line-height: 18px; }
  blockquote { padding-left: 12px; border-left: 2px solid var(--border-strong); color: var(--ink-secondary); }
  hr { border: 0; border-top: 1px solid var(--border); margin: 16px 0; }
  .wide { overflow: auto; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid var(--border); padding: 4px 8px; text-align: left; vertical-align: top; }
  /* #196: "anywhere" shrinks a column to one character. Keep words whole; .wide scrolls. */
  th, td { overflow-wrap: normal; }
  th { font-weight: 650; }
  .link { color: var(--accent); text-decoration: underline; }
  .href { color: var(--ink-tertiary); }
</style>
