import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { createServerSupabase } from "@/lib/supabase/server";

const ALLOWED_OTP_TYPES = new Set<EmailOtpType>([
  "magiclink",
  "recovery",
  "email",
  "signup",
  "invite",
]);

function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/chat";
  }
  return raw;
}

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type");
  const code = searchParams.get("code");
  const nextPath = safeNext(searchParams.get("next"));

  const supabase = await createServerSupabase();

  if (tokenHash && rawType && ALLOWED_OTP_TYPES.has(rawType as EmailOtpType)) {
    const otpType = rawType as EmailOtpType;
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpType,
    });
    if (!error) {
      return NextResponse.redirect(new URL(nextPath, request.url));
    }
    const errorCode = otpType === "recovery" ? "reset_link_expired" : "google_failed";
    return NextResponse.redirect(new URL(`/login?error=${errorCode}`, request.url));
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(new URL(nextPath, request.url));
    }
    return NextResponse.redirect(new URL("/login?error=google_failed", request.url));
  }

  return NextResponse.redirect(new URL("/login?error=invalid_link", request.url));
}
