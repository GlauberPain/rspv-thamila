import { C } from "../Constants";
import {
	Caduceus,
	DiplomaIcon,
	Heart,
	LaurelLeft,
	LaurelRight,
	Sparkle,
	Stethoscope,
} from "../Icons";
import { MainPhotoPlaceholder } from "../MainPhotoPlaceholder";

export function GalleryHero() {
	return (
		<section
			style={{
				background: C.white,
				minHeight: "min(82vh, 680px)",
				display: "flex",
				alignItems: "center",
				padding: "clamp(36px, 5vw, 64px) clamp(20px, 6vw, 72px) clamp(28px, 4vw, 44px)",
				position: "relative",
				overflow: "hidden",
			}}
		>
			{/* Dot pattern — top right */}
			<div
				aria-hidden="true"
				style={{
					position: "absolute",
					top: 0,
					right: 0,
					width: 220,
					height: 220,
					backgroundImage: `radial-gradient(circle, ${C.pink} 1.5px, transparent 1.5px)`,
					backgroundSize: "18px 18px",
					opacity: 0.18,
					pointerEvents: "none",
				}}
			/>

			{/* Dot pattern — bottom left */}
			<div
				aria-hidden="true"
				style={{
					position: "absolute",
					bottom: 20,
					left: 0,
					width: 160,
					height: 160,
					backgroundImage: `radial-gradient(circle, ${C.red} 1.5px, transparent 1.5px)`,
					backgroundSize: "16px 16px",
					opacity: 0.07,
					pointerEvents: "none",
				}}
			/>

			<div
				style={{
					width: "100%",
					maxWidth: 1160,
					margin: "0 auto",
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
					gap: "36px 64px",
					alignItems: "center",
				}}
			>
				{/* LEFT: Editorial headline */}
				<div>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: 10,
							marginBottom: 12,
						}}
					>
						<Heart size={15} color={C.pink} />
						<Heart size={19} color={C.red} />
						<p
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: "clamp(0.85rem, 1.6vw, 1rem)",
								color: C.red,
								letterSpacing: "0.06em",
								textTransform: "uppercase",
								margin: 0,
							}}
						>
							É OFICIAL · ÁLBUM DE FORMATURA
						</p>
						<Heart size={15} color={C.pink} />
					</div>

					<div style={{ position: "relative", marginBottom: 14 }}>
						<Sparkle
							size={18}
							color={C.red}
							style={{ position: "absolute", top: -12, left: -4 }}
						/>
						<Sparkle
							size={12}
							color={C.pink}
							style={{ position: "absolute", top: 6, right: 12 }}
						/>
						<h1
							className="font-buffalo font-normal text-black m-0 tracking-[-0.01em]"
							style={{
								fontFamily: "'Buffalo', cursive",
								fontSize: "clamp(4.4rem, 10.5vw, 7.6rem)",
								lineHeight: 0.82,
								margin: 0,
							}}
						>
							Já <span style={{ color: C.red }}>Formei!!</span>
						</h1>
					</div>

					<p
						style={{
							fontFamily: "'Bree Serif', serif",
							fontSize: "clamp(1.05rem, 2.2vw, 1.35rem)",
							color: C.black,
							margin: "14px 0 22px",
						}}
					>
						Reviva cada momento da minha formatura
					</p>

					{/* Name with laurels */}
					<div
						style={{
							display: "inline-flex",
							flexDirection: "column",
							alignItems: "flex-start",
							marginBottom: 18,
						}}
					>
						<div style={{ display: "flex", alignItems: "center", gap: 0 }}>
							<LaurelLeft size={52} />
							<p
								style={{
									fontFamily: "'Bree Serif', serif",
									fontSize: "clamp(1.2rem, 2.7vw, 1.75rem)",
									color: C.red,
									lineHeight: 1.15,
									margin: "0 10px",
								}}
							>
								Thamila Oliveira da Silva
							</p>
							<LaurelRight size={52} />
						</div>
						<p
							style={{
								fontFamily: "system-ui, sans-serif",
								fontSize: 10,
								color: C.muted1,
								letterSpacing: "0.18em",
								textTransform: "uppercase",
								marginTop: 6,
								marginLeft: 52,
							}}
						>
							Médica · 20 de novembro de 2026 · Canto do Vinho
						</p>
					</div>

					<p
						style={{
							fontFamily: "system-ui, sans-serif",
							fontSize: "clamp(14px, 1.5vw, 15.5px)",
							color: C.muted1,
							lineHeight: 1.7,
							maxWidth: 460,
							margin: 0,
						}}
					>
						Obrigado por fazer parte dessa conquista inesquecível! Navegue pelos
						álbuns, clique em qualquer foto para ampliar e baixe suas lembranças
						favoritas. <span style={{ color: C.pink }}>♡</span>
					</p>

					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: 12,
							marginTop: 28,
							opacity: 0.55,
						}}
					>
						<div
							style={{
								height: 2,
								width: 36,
								background: C.red,
								borderRadius: 1,
							}}
						/>
						<Caduceus size={18} />
						<DiplomaIcon size={18} />
						<Stethoscope size={18} />
						<div
							style={{
								height: 2,
								flex: 1,
								background: "linear-gradient(to right, rgba(153,20,33,0.5), transparent)",
								borderRadius: 1,
							}}
						/>
					</div>
				</div>

				{/* RIGHT: Compact portrait */}
				<div
					style={{
						display: "flex",
						justifyContent: "center",
						padding: "16px clamp(0px, 2vw, 24px) 0",
					}}
				>
					<div style={{ width: "100%", maxWidth: 270 }}>
						<MainPhotoPlaceholder />
					</div>
				</div>
			</div>
		</section>
	);
}
