import { useEffect, useRef, useState } from "react";
import { C } from "../Constants";
import {
	fetchAdminProfile,
	fetchApiHealth,
	fetchPendingSubmissions,
	loginAdminWithPassword,
	saveAdminToken,
} from "../../services/uploadAdminService";
import type { AdminUser, ApiHealth } from "../../types/gallery";
import { CloseIcon, GoogleLogoIcon } from "./GalleryIcons";

declare global {
	interface Window {
		google?: {
			accounts: {
				id: {
					initialize: (config: {
						client_id: string;
						callback: (response: { credential?: string }) => void;
					}) => void;
					renderButton: (
						parent: HTMLElement,
						options: Record<string, string | number>,
					) => void;
					disableAutoSelect: () => void;
				};
			};
		};
	}
}

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();

interface AdminModerationModalProps {
	onClose: () => void;
	onLoginSuccess: (admin: AdminUser, pendingCount: number) => void;
}

export function AdminModerationModal({
	onClose,
	onLoginSuccess,
}: AdminModerationModalProps) {
	const [health, setHealth] = useState<ApiHealth | null>(null);
	const [passwordInput, setPasswordInput] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const googleBtnRef = useRef<HTMLDivElement | null>(null);
	const onLoginSuccessRef = useRef(onLoginSuccess);

	useEffect(() => {
		onLoginSuccessRef.current = onLoginSuccess;
	}, [onLoginSuccess]);

	useEffect(() => {
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.body.style.overflow = prevOverflow;
		};
	}, []);

	useEffect(() => {
		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === "Escape") onClose();
		}
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [onClose]);

	useEffect(() => {
		let cancelled = false;
		fetchApiHealth()
			.then((data) => {
				if (!cancelled) setHealth(data);
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	async function completeLogin(token: string) {
		setLoading(true);
		setError(null);
		try {
			const [admin, pending] = await Promise.all([
				fetchAdminProfile(token),
				fetchPendingSubmissions(token),
			]);
			saveAdminToken(token);
			onLoginSuccessRef.current(admin, pending.length);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro ao validar login.");
			setLoading(false);
		}
	}

	useEffect(() => {
		if (!GOOGLE_CLIENT_ID) return;

		let cancelled = false;

		function renderGoogleButton() {
			if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return;
			window.google.accounts.id.initialize({
				client_id: GOOGLE_CLIENT_ID,
				callback: (response) => {
					const credential = response.credential;
					if (!credential) return;
					void completeLogin(credential);
				},
			});
			googleBtnRef.current.innerHTML = "";
			window.google.accounts.id.renderButton(googleBtnRef.current, {
				theme: "outline",
				size: "large",
				shape: "pill",
				text: "signin_with",
				locale: "pt-BR",
			});
		}

		if (window.google?.accounts?.id) {
			renderGoogleButton();
			return () => {
				cancelled = true;
			};
		}

		const script = document.createElement("script");
		script.src = "https://accounts.google.com/gsi/client";
		script.async = true;
		script.defer = true;
		script.onload = renderGoogleButton;
		document.head.appendChild(script);

		return () => {
			cancelled = true;
		};
	}, []);

	async function handlePasswordLogin(e: React.FormEvent) {
		e.preventDefault();
		if (!passwordInput.trim()) return;
		setLoading(true);
		setError(null);
		try {
			const session = await loginAdminWithPassword(passwordInput);
			setPasswordInput("");
			await completeLogin(session.token);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Senha incorreta.");
			setLoading(false);
		}
	}

	const canUseGoogle = Boolean(GOOGLE_CLIENT_ID);
	const canUsePassword = Boolean(health?.passwordAuthConfigured);

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Login do administrador"
			className="gallery-modal-backdrop"
			onClick={onClose}
			style={{
				position: "fixed",
				inset: 0,
				zIndex: 100,
				background: "rgba(18, 8, 11, 0.72)",
				backdropFilter: "blur(8px)",
				WebkitBackdropFilter: "blur(8px)",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				padding: "20px 16px",
			}}
		>
			<div
				onClick={(e) => e.stopPropagation()}
				className="gallery-fade-up"
				style={{
					width: "100%",
					maxWidth: 440,
					background: C.white,
					borderRadius: 24,
					border: `2px solid ${C.pinkLight}`,
					boxShadow: "0 24px 64px rgba(18, 8, 11, 0.35)",
					overflow: "hidden",
				}}
			>
				{/* Header */}
				<div
					style={{
						padding: "16px 20px",
						borderBottom: `1px solid ${C.pinkLight}`,
						background: C.blush,
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 12,
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
						<GoogleLogoIcon size={22} />
						<h3
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 18,
								color: C.black,
								margin: 0,
							}}
						>
							Login do Administrador
						</h3>
					</div>

					<button
						type="button"
						onClick={onClose}
						aria-label="Fechar janela de login"
						style={{
							width: 34,
							height: 34,
							borderRadius: "50%",
							border: `1.5px solid ${C.pinkLight}`,
							background: C.white,
							color: C.black,
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							cursor: "pointer",
						}}
					>
						<CloseIcon size={17} />
					</button>
				</div>

				{/* Body */}
				<div
					style={{
						padding: "26px 22px",
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						gap: 16,
						textAlign: "center",
					}}
				>
					{error && (
						<div
							style={{
								width: "100%",
								padding: "10px 14px",
								borderRadius: 12,
								background: "#FFF3F4",
								border: "1.5px solid #F0AEB3",
								color: C.red,
								fontFamily: "system-ui, sans-serif",
								fontSize: 12.5,
							}}
						>
							{error}
						</div>
					)}

					{!canUseGoogle && !canUsePassword ? (
						<p
							style={{
								fontFamily: "system-ui, sans-serif",
								fontSize: 13,
								color: C.muted1,
								lineHeight: 1.6,
								margin: 0,
							}}
						>
							Configure <code>VITE_GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_ID</code> e{" "}
							<code>ADMIN_EMAILS</code> no arquivo <code>.env</code> (ou <code>ADMIN_PASSWORD</code>)
							e reinicie os servidores.
						</p>
					) : (
						<>
							<p
								style={{
									fontFamily: "system-ui, sans-serif",
									fontSize: 13.5,
									color: C.muted1,
									margin: 0,
									lineHeight: 1.55,
								}}
							>
								Ao entrar, você será direcionado para a página de{" "}
								<strong style={{ color: C.black }}>pendentes de moderação</strong>.
							</p>

							{loading ? (
								<span style={{ fontFamily: "system-ui, sans-serif", fontSize: 13, color: C.red }}>
									Verificando acesso...
								</span>
							) : (
								<>
									{canUseGoogle && <div ref={googleBtnRef} />}

									{canUseGoogle && canUsePassword && (
										<div
											style={{
												display: "flex",
												alignItems: "center",
												gap: 10,
												width: "100%",
												color: C.muted2,
												fontSize: 12,
											}}
										>
											<div style={{ flex: 1, height: 1, background: C.pinkLight }} />
											<span>ou</span>
											<div style={{ flex: 1, height: 1, background: C.pinkLight }} />
										</div>
									)}

									{canUsePassword && (
										<form
											onSubmit={(e) => void handlePasswordLogin(e)}
											style={{
												display: "flex",
												flexDirection: "column",
												gap: 10,
												width: "100%",
											}}
										>
											<input
												type="password"
												placeholder="Senha do administrador"
												value={passwordInput}
												onChange={(e) => setPasswordInput(e.target.value)}
												style={{
													padding: "11px 14px",
													borderRadius: 10,
													border: `1.5px solid ${C.pinkLight}`,
													fontFamily: "system-ui, sans-serif",
													fontSize: 14,
													outline: "none",
												}}
											/>
											<button
												type="submit"
												style={{
													padding: "11px 18px",
													borderRadius: 10,
													border: "none",
													background: C.red,
													color: C.white,
													fontFamily: "'Bree Serif', serif",
													fontSize: 14,
													cursor: "pointer",
												}}
											>
												Entrar com senha
											</button>
										</form>
									)}
								</>
							)}
						</>
					)}
				</div>
			</div>
		</div>
	);
}
