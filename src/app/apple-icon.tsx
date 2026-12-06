import { ImageResponse } from "next/og";
import { brand, svgDataUri } from "./_og/assets";

// iOS ignores SVG icons, so iMessage and the home screen need this PNG. It's a full-bleed
// square: iOS rounds the corners itself, and transparent corners would show up black.

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default async function AppleIcon() {
  const happy = await svgDataUri("buddy/happy.svg");
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: brand.canvas,
        }}
      >
        <img src={happy} width={150} height={150} alt="" />
      </div>
    ),
    size,
  );
}
