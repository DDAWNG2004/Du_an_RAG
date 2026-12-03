"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

import { CitationChips } from "@/components/Citations";
import { Markdown } from "@/components/Markdown";
import { Badge, Button, Textarea, cn } from "@/components/ui";
import { useChatStream } from "@/hooks/useChatStream";
import { apiRequest, getAccessToken } from "@/lib/api";
import { savePreferences, usePreferences } from "@/lib/preferences";
import type { AnswerMode, AppMeta, Citation } from "@/lib/types";

interface ChatEntry {
  key: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  aborted?: boolean;
}

const ACTIVE_STATUSES = new Set(["connecting", "streaming", "reconnecting"]);

export interface RagChatPanelProps {
  lessonTitle?: string | null;
  suggestions?: string[];
  externalPrompt?: { id: number; text: string } | null;
  onClose?: () => void;
}

export function RagChatPanel({
  lessonTitle,
  suggestions,
  externalPrompt,
  onClose,
}: RagChatPanelProps) {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  const committedRef = useRef<string | null>(null);
  const abortedRef = useRef<string | null>(null);
  const lastExternalIdRef = useRef<number>(0);
  const [composer, setComposer] = useState("");
  const preferences = usePreferences();
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const stream = useChatStream({ getAccessToken });
  const busy = ACTIVE_STATUSES.has(stream.status);
  const maxChars = meta?.max_question_chars ?? 4000;

  useEffect(() => {
    apiRequest<AppMeta>("/meta")
      .then(setMeta)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (stream.status !== "done" || !stream.requestId) {
      return;
    }
    if (committedRef.current === stream.requestId) {
      return;
    }
    committedRef.current = stream.requestId;
    const question = pendingRef.current;
    pendingRef.current = null;
    setPendingQuestion(null);
    if (!question) {
      return;
    }
    const citations = stream.citations?.items ?? [];
    setEntries((prev) => [
      ...prev,
      { key: `u-${stream.requestId}`, role: "user", content: question, citations: [] },
      {
        key: `a-${stream.requestId}`,
        role: "assistant",
        content: stream.answer,
        citations,
      },
    ]);
  }, [stream.status, stream.requestId, stream.answer, stream.citations]);

  useEffect(() => {
    if (stream.status !== "aborted") {
      return;
    }
    const question = pendingRef.current;
    if (!question) {
      return;
    }
    const guardKey = stream.requestId ?? question;
    if (abortedRef.current === guardKey) {
      return;
    }
    abortedRef.current = guardKey;
    const citations = stream.citations?.items ?? [];
    pendingRef.current = null;
    setPendingQuestion(null);
    const key = `aborted-${Date.now()}`;
    setEntries((prev) => [
      ...prev,
      { key: `${key}-u`, role: "user", content: question, citations: [] },
      {
        key: `${key}-a`,
        role: "assistant",
        content: stream.answer,
        citations,
        aborted: true,
      },
    ]);
  }, [stream.status, stream.answer, stream.citations, stream.requestId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [entries.length, pendingQuestion, stream.answer.length]);

  const submit = useCallback(
    (raw: string) => {
      const question = raw.trim();
      if (!question || busy) {
        return;
      }
      setComposer("");
      setPendingQuestion(question);
      pendingRef.current = question;
      void stream.send({
        question,
        sessionId: stream.sessionId ?? sessionId,
        mode: preferences.mode,
        language: preferences.language,
        model: preferences.model || undefined,
      });
    },
    [busy, preferences, sessionId, stream],
  );

  useEffect(() => {
    if (!externalPrompt || externalPrompt.id === lastExternalIdRef.current) {
      return;
    }
    lastExternalIdRef.current = externalPrompt.id;
    submit(externalPrompt.text);
  }, [externalPrompt, submit]);

  const startNewChat = () => {
    stream.reset();
    committedRef.current = null;
    pendingRef.current = null;
    setPendingQuestion(null);
    setEntries([]);
    setSessionId(null);
    setComposer("");
  };

  const setMode = (mode: AnswerMode) => {
    savePreferences({ ...preferences, mode });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit(composer);
    }
  };

  const retry = () => {
    if (!pendingRef.current) {
      return;
    }
    void stream.send({
      question: pendingRef.current,
      sessionId: stream.sessionId ?? sessionId,
      mode: preferences.mode,
      language: preferences.language,
      model: preferences.model || undefined,
    });
  };

  const quickChips =
    suggestions && suggestions.length > 0
      ? suggestions
      : lessonTitle
        ? [
            `Tóm tắt kiến thức trọng tâm của bài "${lessonTitle}"`,
            `Cho ví dụ tình huống thi AWS SAA-C03 liên quan đến "${lessonTitle}"`,
          ]
        : [
            "So sánh Multi-AZ và Read Replica của Amazon RDS.",
            "Khi nào dùng S3 Glacier Instant Retrieval?",
          ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-brand-900">
            <span className="size-2 rounded-full bg-success" aria-hidden="true" />
            <span className="truncate">Trợ lý Hỏi đáp RAG</span>
          </div>
          <p className="truncate text-xs text-muted">
            Trả lời dựa trên kho tài liệu gốc · Có trích dẫn PDF
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={startNewChat}
            disabled={busy}
            title="Bắt đầu cuộc trò chuyện mới"
          >
            Mới
          </Button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Thu gọn khung Chatbot RAG"
              className="inline-flex size-8 items-center justify-center rounded-lg border border-line text-xs text-muted hover:border-brand-300 hover:text-brand-800"
            >
              ✕
            </button>
          ) : null}
        </div>
      </div>

      {/* Mode Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/60 px-3.5 py-2">
        <div
          role="group"
          aria-label="Chế độ trả lời"
          className="inline-flex rounded-lg bg-surface p-0.5 text-xs font-medium"
        >
          <button
            type="button"
            aria-pressed={preferences.mode === "fast"}
            onClick={() => setMode("fast")}
            disabled={busy}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              preferences.mode === "fast"
                ? "bg-white text-brand-800 shadow-xs"
                : "text-muted hover:text-brand-700",
            )}
          >
            Nhanh
          </button>
          <button
            type="button"
            aria-pressed={preferences.mode === "step_by_step"}
            onClick={() => setMode("step_by_step")}
            disabled={busy}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              preferences.mode === "step_by_step"
                ? "bg-white text-brand-800 shadow-xs"
                : "text-muted hover:text-brand-700",
            )}
          >
            Từng bước (CoT)
          </button>
        </div>
        {preferences.language === "en" ? <Badge tone="muted">English</Badge> : null}
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3">
        <div className="flex flex-col gap-3">
          {entries.length === 0 && !pendingQuestion ? (
            <div className="rounded-xl border border-line bg-brand-50/50 p-3.5 text-xs leading-relaxed text-muted">
              <p className="font-semibold text-brand-900">Hỏi đáp ngay trong lúc học</p>
              <p className="mt-1">
                Đặt câu hỏi về bài giảng đang xem hoặc bất kỳ dịch vụ AWS nào. Mọi câu trả lời đều
                có trích dẫn bấm mở thẳng trang PDF gốc.
              </p>
            </div>
          ) : null}

          {entries.map((entry) =>
            entry.role === "user" ? (
              <div key={entry.key} className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-br-md bg-brand-700 px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-xs">
                  {entry.content}
                </div>
              </div>
            ) : (
              <div key={entry.key} className="flex justify-start">
                <div className="w-full max-w-[95%] rounded-2xl rounded-bl-md border border-line bg-white px-3.5 py-2.5 text-xs shadow-xs">
                  {entry.content ? (
                    <Markdown>{entry.content}</Markdown>
                  ) : (
                    <p className="italic text-muted">Bạn đã dừng trước khi có câu trả lời.</p>
                  )}
                  {entry.aborted ? (
                    <p className="mt-2 text-xs font-medium text-accent">
                      Câu trả lời đã bị dừng giữa chừng.
                    </p>
                  ) : null}
                  {entry.citations.length ? (
                    <div className="mt-2.5 border-t border-line pt-2.5">
                      <CitationChips citations={entry.citations} />
                    </div>
                  ) : null}
                </div>
              </div>
            ),
          )}

          {pendingQuestion ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-br-md bg-brand-700 px-3.5 py-2.5 text-xs leading-relaxed text-white shadow-xs">
                  {pendingQuestion}
                </div>
              </div>
              <div className="flex justify-start">
                <div className="w-full max-w-[95%] rounded-2xl rounded-bl-md border border-line bg-white px-3.5 py-2.5 text-xs shadow-xs">
                  {stream.status === "error" ? (
                    <div className="flex flex-col gap-2">
                      <p className="text-danger">
                        {stream.error?.message ?? "Không nhận được câu trả lời."}
                      </p>
                      <div className="flex gap-2">
                        <Button size="sm" onClick={retry}>
                          Thử lại
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            pendingRef.current = null;
                            setPendingQuestion(null);
                            stream.reset();
                          }}
                        >
                          Bỏ qua
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2.5">
                      {stream.answer ? (
                        <>
                          <Markdown>{stream.answer}</Markdown>
                          <span aria-hidden="true" className="streaming-caret" />
                        </>
                      ) : (
                        <p className="text-muted">
                          {stream.status === "reconnecting"
                            ? "Đang kết nối lại..."
                            : "Đang truy hồi tài liệu và soạn câu trả lời..."}
                        </p>
                      )}
                      {stream.citations?.items?.length ? (
                        <CitationChips citations={stream.citations.items} />
                      ) : null}
                      <div className="flex justify-end border-t border-line pt-2">
                        <Button variant="secondary" size="sm" onClick={stream.cancel}>
                          Dừng
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          <div ref={bottomRef} aria-hidden="true" className="h-px" />
        </div>
      </div>

      {/* Contextual Suggestion Chips */}
      <div className="flex flex-wrap gap-1.5 border-t border-line bg-surface/50 px-3 py-2">
        {quickChips.slice(0, 2).map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={busy}
            onClick={() => submit(chip)}
            className="max-w-full truncate rounded-full border border-line bg-white px-2.5 py-1 text-xs text-muted transition-colors hover:border-brand-400 hover:text-brand-800 disabled:opacity-50"
            title={chip}
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Composer */}
      <div className="border-t border-line p-3">
        <div className="flex items-end gap-2">
          <Textarea
            rows={2}
            value={composer}
            maxLength={maxChars}
            onChange={(e) => setComposer(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Nhập câu hỏi về bài học..."
            className="text-xs"
          />
          <Button
            size="sm"
            onClick={() => submit(composer)}
            disabled={busy || composer.trim().length === 0}
            className="shrink-0"
          >
            Gửi
          </Button>
        </div>
      </div>
    </div>
  );
}
