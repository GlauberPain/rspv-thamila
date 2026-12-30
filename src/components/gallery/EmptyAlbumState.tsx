import { C } from "../Constants";
import { GradCap, Heart, Sparkle } from "../Icons";

export function EmptyAlbumState({ albumLabel }: { albumLabel: string }) {
	const lower = albumLabel.toLowerCase();

	return (
		<div
			className="gallery-fade-up"
			style={{
				maxWidth: 680,
				margin: "32px auto",
				padding: "clamp(48px, 8vw, 76px) clamp(24px, 5vw, 48px)",
				background: `linear-gradient(180deg, ${C.blush} 0%, ${C.pinkSoft} 100%)`,
				border: `2px dashed ${C.pink}`,
				borderRadius: 28,
				textAlign: "center",
				position: "relative",
				overflow: "hidden",
				boxShadow: "0 12px 36px rgba(153,20,33,0.06)",
			}}
		>
			<Sparkle
				size={22}
				color={C.pink}
				style={{ position: "absolute", top: 24, left: 28, opacity: 0.65 }}
			/>
			<Heart
				size={18}
				color={C.red}
				style={{ position: "absolute", top: 30, right: 32, opacity: 0.35 }}
			/>
			<Sparkle
				size={15}
				color={C.red}
				style={{ position: "absolute", bottom: 26, right: 42, opacity: 0.35 }}
			/>
			<Heart
				size={16}
				color={C.pink}
				style={{ position: "absolute", bottom: 28, left: 40, opacity: 0.55 }}
			/>

			<div
				style={{
					width: 88,
					height: 88,
					margin: "0 auto 24px",
					borderRadius: "50%",
					background: C.white,
					border: `2px solid ${C.pinkLight}`,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					boxShadow: "0 10px 26px rgba(153,20,33,0.1)",
				}}
			>
				<GradCap size={48} />
			</div>

			<p
				style={{
					fontFamily: "system-ui, sans-serif",
					fontSize: 11,
					fontWeight: 600,
					letterSpacing: "0.2em",
					textTransform: "uppercase",
					color: C.muted2,
					marginBottom: 10,
				}}
			>
				Álbum · {albumLabel}
			</p>

			<h3
				style={{
					fontFamily: "'Bree Serif', serif",
					fontSize: "clamp(1.85rem, 4.5vw, 2.6rem)",
					color: C.red,
					margin: "0 0 14px",
					lineHeight: 1.15,
				}}
			>
				Em breve...
			</h3>

			<p
				style={{
					fontFamily: "system-ui, sans-serif",
					fontSize: "clamp(14px, 1.8vw, 16px)",
					color: C.muted1,
					lineHeight: 1.7,
					maxWidth: 440,
					margin: "0 auto",
				}}
			>
				As fotos da {lower} serão publicadas aqui assim que ficarem prontas.
				Volte em breve para reviver esse momento especial!{" "}
				<span style={{ color: C.red }}>♡</span>
			</p>
		</div>
	);
}
