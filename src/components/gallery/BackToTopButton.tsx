import { useEffect, useState } from "react";
import { C } from "../Constants";
import { ArrowUpIcon } from "./GalleryIcons";

export function BackToTopButton({
	onBeforeScrollTop,
}: {
	onBeforeScrollTop?: () => void;
}) {
	const [visible, setVisible] = useState(false);
	const [hovered, setHovered] = useState(false);

	useEffect(() => {
		function handleScroll() {
			setVisible(window.scrollY > 320);
		}

		handleScroll();
		window.addEventListener("scroll", handleScroll, { passive: true });
		return () => window.removeEventListener("scroll", handleScroll);
	}, []);

	function scrollToTop() {
		if (onBeforeScrollTop) {
			onBeforeScrollTop();
		} else {
			window.scrollTo({ top: 0, behavior: "smooth" });
		}
	}

	return (
		<button
			type="button"
			onClick={scrollToTop}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => setHovered(false)}
			aria-label="Voltar ao topo da página"
			title="Voltar ao topo"
			style={{
				position: "fixed",
				right: "clamp(16px, 3vw, 28px)",
				bottom: "clamp(16px, 3vw, 28px)",
				zIndex: 45,
				width: 52,
				height: 52,
				borderRadius: "50%",
				border: "2px solid rgba(255,255,255,0.28)",
				background: `linear-gradient(135deg, ${C.red} 0%, ${C.redDeep} 100%)`,
				color: C.white,
				cursor: "pointer",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				boxShadow: hovered
					? "0 12px 30px rgba(153,20,33,0.42)"
					: "0 8px 24px rgba(153,20,33,0.32)",
				opacity: visible ? 1 : 0,
				transform: visible
					? hovered
						? "translateY(-3px) scale(1.06)"
						: "translateY(0) scale(1)"
					: "translateY(16px) scale(0.88)",
				pointerEvents: visible ? "auto" : "none",
				transition: "opacity 0.28s ease, transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.2s ease",
			}}
		>
			<ArrowUpIcon size={22} />
		</button>
	);
}
