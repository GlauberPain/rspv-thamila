import { C } from "./Constants";
import { Heart, Sparkle } from "./Icons";

export function Footer() {
	return (
		<footer
			style={{
				padding: "40px 24px",
				background: C.black,
				textAlign: "center",
			}}
		>
			<div
				style={{
					display: "flex",
					justifyContent: "center",
					gap: 12,
					marginBottom: 16,
				}}
			>
				<Heart size={12} color={C.pink} style={{ opacity: 0.55 }} />
				<Sparkle size={10} color={C.red} style={{ opacity: 0.45 }} />
				<Heart size={12} color={C.pink} style={{ opacity: 0.55 }} />
			</div>
			<p
				style={{
					fontFamily: "'Bree Serif', serif",
					fontSize: 13,
					color: "rgba(255,255,255,0.35)",
					letterSpacing: "0.06em",
				}}
			>
				Formatura de Medicina · Thamila Oliveira da Silva · 2026
			</p>
		</footer>
	);
}
