import { ImageResponse } from "next/og";
import { brand, ogFonts, svgDataUri } from "./_og/assets";

// The card iMessage, Slack, WhatsApp, X and LinkedIn show when someone shares a Buddy
// link. Rendered once at build time. Copy follows brand/VOICE.md (landing headline).

export const alt = "Buddy: plans with friends, minus the group chat.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image() {
  const [fonts, happy, huddle, underline] = await Promise.all([
    ogFonts(),
    svgDataUri("buddy/happy.svg"),
    svgDataUri("buddy/huddle.svg"),
    svgDataUri("buddy/doodle-underline.svg"),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          background: brand.canvas,
          padding: "0 72px",
          fontFamily: "Figtree",
          color: brand.ink,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: 640 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <img src={happy} width={76} height={76} alt="" />
            <span style={{ fontFamily: "Fraunces", fontSize: 48, letterSpacing: "-0.02em" }}>
              Buddy
            </span>
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              marginTop: 36,
              fontFamily: "Fraunces",
              fontSize: 68,
              lineHeight: 1.08,
              letterSpacing: "-0.02em",
            }}
          >
            <span>Plans with friends,</span>
            <span>minus the</span>
            <div style={{ display: "flex", flexDirection: "column", alignSelf: "flex-start" }}>
              <span>group chat.</span>
              <img src={underline} width={340} height={18} alt="" style={{ marginTop: -2 }} />
            </div>
          </div>
          <div style={{ marginTop: 32, fontSize: 30, lineHeight: 1.35, color: brand.inkMuted }}>
            Your Buddy checks with your friends&apos; Buddies and finds a time that works. You just
            say yes.
          </div>
        </div>
        <img src={huddle} width={420} height={249} alt="" style={{ marginLeft: "auto" }} />
      </div>
    ),
    { ...size, fonts },
  );
}
