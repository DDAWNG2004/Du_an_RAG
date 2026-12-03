"use client";

import ReactMarkdown from "react-markdown";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import remarkGfm from "remark-gfm";

import { resolveCourseMediaUrl } from "@/lib/api";

const schema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), "target", "rel"],
    img: [...(defaultSchema.attributes?.img ?? []), "src", "alt", "title"],
  },
};

export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown text-[15px] text-ink">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, schema]]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          img: ({ src, alt }) => {
            const resolved = typeof src === "string" ? resolveCourseMediaUrl(src) : "";
            if (!resolved) {
              return null;
            }
            return (
              <span className="my-3 block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={resolved}
                  alt={alt ?? "Hình minh họa bài học"}
                  loading="lazy"
                  className="max-h-[520px] max-w-full rounded-xl border border-line object-contain shadow-xs"
                />
                {alt ? (
                  <span className="mt-1.5 block text-xs italic text-muted">{alt}</span>
                ) : null}
              </span>
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
