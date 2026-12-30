import perfilImage from "../assets/centro.svg";
import esquerdaImage from "../assets/esquerda.svg";
import direitaImage from "../assets/direita.svg";
import { C } from "./Constants";
import { GradCap, Heart, Sparkle, Stethoscope } from "./Icons";

export function MainPhotoPlaceholder() {
	return (
		<div
			style={{
				position: "relative",
				width: "100%",
				maxWidth: 340,
				margin: "0 auto",
			}}
		>
			{/* Grad cap floating above */}
			<div
				style={{
					position: "absolute",
					top: -32,
					right: 24,
					zIndex: 3,
					transform: "rotate(8deg)",
				}}
			>
				<GradCap size={48} />
			</div>

			{/* Pink sparkle top-left */}
			<Sparkle
				size={18}
				color={C.pink}
				style={{ position: "absolute", top: 12, left: -4, zIndex: 3 }}
			/>

			{/* Small heart top-right */}
			<Heart
				size={14}
				color={C.red}
				style={{
					position: "absolute",
					top: 6,
					right: 6,
					zIndex: 3,
					opacity: 0.7,
				}}
			/>

			{/* Main portrait frame */}
			<div
				aria-label="Espaço para foto principal da formanda"
				style={{
					width: "100%",
					paddingBottom: "133%",
					position: "relative",
					borderRadius: "180px 180px 28px 28px",
					background:
						"linear-gradient(170deg, #FCE8EF 0%, #F9DCEA 40%, #F4D2E4 100%)",
					border: `2px solid ${C.pink}`,
					overflow: "hidden",
					boxShadow:
						"8px 16px 48px rgba(153,20,33,0.14), 0 2px 8px rgba(244,126,153,0.2)",
				}}
			>
				<img
					src={perfilImage}
					alt="Foto de perfil"
					style={{
						width: "100%",
						height: "100%",
						objectFit: "cover",
						position: "absolute",
						top: 0,
						left: 0,
					}}
				/>
				{/* Inner soft vignette */}
				<div
					style={{
						position: "absolute",
						inset: 0,
						background:
							"radial-gradient(ellipse at 50% 85%, rgba(244,126,153,0.12) 0%, transparent 70%)",
						pointerEvents: "none",
					}}
				/>
			</div>

			{/* Secondary photo — sage circle, left */}
			<div
				aria-label="Espaço para foto secundária"
				style={{
					position: "absolute",
					top: 72,
					left: -56,
					width: 88,
					height: 88,
					borderRadius: "50%",
					background: "linear-gradient(135deg, #E3F2ED 0%, #D0EAE2 100%)",
					border: `2.5px solid ${C.sage}`,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					boxShadow: "0 4px 18px rgba(50,123,100,0.18)",
					zIndex: 2,
					overflow: "hidden",
				}}
			>
				<img
					src={esquerdaImage}
					alt="Foto secundária esquerda"
					style={{
						width: "100%",
						height: "100%",
						objectFit: "cover",
					}}
				/>
			</div>

			{/* Secondary photo — pink rounded square, right, rotated */}
			<div
				aria-label="Espaço para foto secundária"
				style={{
					position: "absolute",
					bottom: 48,
					right: -44,
					width: 76,
					height: 76,
					borderRadius: 14,
					background: "linear-gradient(135deg, #FDE8F0 0%, #FBD8E8 100%)",
					border: `2.5px solid ${C.pink}`,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					boxShadow: "0 4px 14px rgba(244,126,153,0.22)",
					transform: "rotate(6deg)",
					zIndex: 2,
					overflow: "hidden",
				}}
			>
				<img
					src={direitaImage}
					alt="Foto secundária direita"
					style={{
						width: "100%",
						height: "100%",
						objectFit: "cover",
					}}
				/>
			</div>

			{/* Stethoscope bottom-left */}
			<Stethoscope
				size={28}
				style={{
					position: "absolute",
					bottom: 6,
					left: -12,
					opacity: 0.65,
					zIndex: 3,
				}}
			/>
		</div>
	);
}
