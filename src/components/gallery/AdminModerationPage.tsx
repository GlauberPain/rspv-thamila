import { useCallback, useEffect, useRef, useState } from "react";
import { C } from "../Constants";
import { Footer } from "../Footer";
import { Heart, Sparkle } from "../Icons";
import {
	approvePendingSubmission,
	clearSavedAdminToken,
	fetchAdminProfile,
	fetchApiHealth,
	fetchPendingMediaBlobUrl,
	fetchPendingSubmissions,
	getSavedAdminToken,
	loginAdminWithPassword,
	rejectPendingSubmission,
	saveAdminToken,
	triggerRefreshHighlights,
} from "../../services/uploadAdminService";
import type {
	AdminUser,
	ApiHealth,
	MediaFilter,
	PendingSubmission,
} from "../../types/gallery";
import {
	CheckIcon,
	ChevronLeftIcon,
	RefreshIcon,
	ShieldIcon,
	TrashIcon,
	VideoIcon,
} from "./GalleryIcons";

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

interface AdminModerationPageProps {
	onBackToGallery: () => void;
	onAdminSessionChange: (admin: AdminUser | null, pendingCount: number) => void;
	onApprovedItem: () => void;
}

function formatDate(iso: string | null): string {
	if (!iso) return "Metadado ausente";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "Data inválida";
	return new Intl.DateTimeFormat("pt-BR", {
		dateStyle: "short",
		timeStyle: "short",
	}).format(date);
}

function formatBytes(bytes: number): string {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function PendingModerationCard({
	item,
	idToken,
	busy,
	onApprove,
	onReject,
}: {
	item: PendingSubmission;
	idToken: string;
	busy: boolean;
	onApprove: (id: string) => void;
	onReject: (id: string) => void;
}) {
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [previewError, setPreviewError] = useState(false);

	useEffect(() => {
		let cancelled = false;
		let createdUrl: string | null = null;

		fetchPendingMediaBlobUrl(idToken, item.id)
			.then((url) => {
				if (cancelled) {
					URL.revokeObjectURL(url);
					return;
				}
				createdUrl = url;
				setPreviewUrl(url);
			})
			.catch(() => {
				if (!cancelled) setPreviewError(true);
			});

		return () => {
			cancelled = true;
			if (createdUrl) {
				URL.revokeObjectURL(createdUrl);
			}
		};
	}, [idToken, item.id]);

	const cvPassed = item.cvConfidence >= item.cvThreshold;

	return (
		<article
			className="gallery-fade-up"
			style={{
				borderRadius: 20,
				border: `1.5px solid ${C.pinkLight}`,
				background: C.white,
				overflow: "hidden",
				boxShadow: "0 8px 24px rgba(153,20,33,0.07)",
				display: "flex",
				flexDirection: "column",
			}}
		>
			{/* Authenticated media preview */}
			<div
				style={{
					background: "#1B0C10",
					height: 240,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					position: "relative",
					overflow: "hidden",
				}}
			>
				{previewError ? (
					<span style={{ color: "rgba(255,255,255,0.65)", fontSize: 13 }}>
						Não foi possível carregar a prévia
					</span>
				) : !previewUrl ? (
					<div className="gallery-shimmer-dark" style={{ position: "absolute", inset: 0 }} />
				) : item.mediaType === "video" ? (
					<video
						src={previewUrl}
						controls
						playsInline
						preload="metadata"
						style={{ width: "100%", height: "100%", objectFit: "contain" }}
					/>
				) : (
					<img
						src={previewUrl}
						alt={item.originalFilename}
						style={{ width: "100%", height: "100%", objectFit: "cover" }}
					/>
				)}

				<div
					style={{
						position: "absolute",
						top: 10,
						left: 10,
						display: "flex",
						gap: 6,
						pointerEvents: "none",
					}}
				>
					<span
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: 4,
							padding: "4px 10px",
							borderRadius: 999,
							background: item.mediaType === "video" ? "rgba(153,20,33,0.9)" : "rgba(18,8,11,0.68)",
							color: C.white,
							fontFamily: "system-ui, sans-serif",
							fontSize: 11,
							fontWeight: 600,
						}}
					>
						{item.mediaType === "video" && <VideoIcon size={12} />}
						{item.mediaType === "video" ? "Vídeo" : "Foto"}
					</span>
					<span
						style={{
							padding: "4px 10px",
							borderRadius: 999,
							background: "rgba(255,255,255,0.9)",
							color: C.red,
							fontFamily: "system-ui, sans-serif",
							fontSize: 11,
							fontWeight: 700,
							textTransform: "capitalize",
						}}
					>
						{item.album}
					</span>
				</div>
			</div>

			{/* Metadata & moderation controls */}
			<div
				style={{
					padding: "16px 18px",
					display: "flex",
					flexDirection: "column",
					gap: 12,
					flex: 1,
				}}
			>
				<div>
					<p
						style={{
							fontFamily: "'Bree Serif', serif",
							fontSize: 15,
							color: C.black,
							margin: 0,
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
						}}
					>
						{item.originalFilename}
					</p>
					<p
						style={{
							fontFamily: "system-ui, sans-serif",
							fontSize: 11.5,
							color: C.muted1,
							margin: "3px 0 0",
						}}
					>
						Enviado em {formatDate(item.uploadedAt)} · {formatBytes(item.sizeBytes)}
					</p>
				</div>

				{/* CV confidence bar */}
				<div>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "space-between",
							fontFamily: "system-ui, sans-serif",
							fontSize: 12,
							marginBottom: 5,
						}}
					>
						<span style={{ color: C.muted1 }}>Confiança visual (CV)</span>
						<strong style={{ color: cvPassed ? C.sage : C.red }}>
							{item.cvConfidence}% / mín. {item.cvThreshold}%
						</strong>
					</div>
					<div
						style={{
							width: "100%",
							height: 7,
							borderRadius: 999,
							background: C.pinkSoft,
							overflow: "hidden",
						}}
					>
						<div
							style={{
								width: `${Math.min(100, Math.max(0, item.cvConfidence))}%`,
								height: "100%",
								borderRadius: 999,
								background: cvPassed ? C.sage : C.red,
								transition: "width 0.3s ease",
							}}
						/>
					</div>
				</div>

				{/* Capture timestamp badge */}
				<div
					style={{
						display: "inline-flex",
						alignSelf: "flex-start",
						alignItems: "center",
						gap: 6,
						padding: "5px 10px",
						borderRadius: 999,
						background: item.withinPartyHours ? "#EAF6F1" : "#FFFAEB",
						border: `1px solid ${item.withinPartyHours ? "#A6D9C4" : "#F2D889"}`,
						color: item.withinPartyHours ? C.sage : "#8A6D1D",
						fontFamily: "system-ui, sans-serif",
						fontSize: 11.5,
						fontWeight: 600,
					}}
				>
					<span>
						{item.withinPartyHours ? "Dentro do horário" : "Horário não validado"}:{" "}
						{formatDate(item.capturedAtIso)}
					</span>
				</div>

				{/* Reasons list */}
				{item.reasons.length > 0 && (
					<ul
						style={{
							margin: 0,
							padding: "10px 12px 10px 28px",
							borderRadius: 12,
							background: "#FFF9FB",
							border: `1px solid ${C.pinkLight}`,
							fontFamily: "system-ui, sans-serif",
							fontSize: 12,
							color: "#7C5A10",
							lineHeight: 1.5,
						}}
					>
						{item.reasons.map((reason) => (
							<li key={reason}>{reason}</li>
						))}
					</ul>
				)}

				<div style={{ display: "flex", gap: 8, marginTop: "auto", paddingTop: 4 }}>
					<button
						type="button"
						disabled={busy}
						onClick={() => onApprove(item.id)}
						style={{
							flex: 1,
							display: "inline-flex",
							alignItems: "center",
							justifyContent: "center",
							gap: 6,
							padding: "10px 14px",
							borderRadius: 12,
							border: "none",
							background: C.sage,
							color: C.white,
							fontFamily: "'Bree Serif', serif",
							fontSize: 13.5,
							cursor: busy ? "wait" : "pointer",
							opacity: busy ? 0.7 : 1,
						}}
					>
						<CheckIcon size={15} />
						<span>Aprovar e publicar</span>
					</button>

					<button
						type="button"
						disabled={busy}
						onClick={() => onReject(item.id)}
						style={{
							display: "inline-flex",
							alignItems: "center",
							justifyContent: "center",
							gap: 6,
							padding: "10px 14px",
							borderRadius: 12,
							border: "1.5px solid #F0AEB3",
							background: "#FFF3F4",
							color: C.red,
							fontFamily: "'Bree Serif', serif",
							fontSize: 13.5,
							cursor: busy ? "wait" : "pointer",
							opacity: busy ? 0.7 : 1,
						}}
					>
						<TrashIcon size={15} />
						<span>Rejeitar</span>
					</button>
				</div>
			</div>
		</article>
	);
}

export function AdminModerationPage({
	onBackToGallery,
	onAdminSessionChange,
	onApprovedItem,
}: AdminModerationPageProps) {
	const [idToken, setIdToken] = useState<string>(getSavedAdminToken);
	const [admin, setAdmin] = useState<AdminUser | null>(null);
	const [health, setHealth] = useState<ApiHealth | null>(null);
	const [passwordInput, setPasswordInput] = useState("");
	const [items, setItems] = useState<PendingSubmission[]>([]);
	const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
	const [loading, setLoading] = useState(false);
	const [actionId, setActionId] = useState<string | null>(null);
	const [refreshingHighlights, setRefreshingHighlights] = useState(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const googleBtnRef = useRef<HTMLDivElement | null>(null);
	const onAdminSessionChangeRef = useRef(onAdminSessionChange);

	useEffect(() => {
		onAdminSessionChangeRef.current = onAdminSessionChange;
	}, [onAdminSessionChange]);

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

	const loadAdminData = useCallback(async (token: string) => {
		setLoading(true);
		setError(null);
		try {
			const [profile, pending] = await Promise.all([
				fetchAdminProfile(token),
				fetchPendingSubmissions(token),
			]);
			setAdmin(profile);
			setItems(pending);
			onAdminSessionChangeRef.current(profile, pending.length);
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Erro ao validar sessão.";
			setError(msg);
			setAdmin(null);
			setItems([]);
			clearSavedAdminToken();
			setIdToken("");
			onAdminSessionChangeRef.current(null, 0);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!idToken) return;
		const timer = window.setTimeout(() => {
			void loadAdminData(idToken);
		}, 0);
		return () => window.clearTimeout(timer);
	}, [idToken, loadAdminData]);

	useEffect(() => {
		if (!GOOGLE_CLIENT_ID || admin) return;

		let cancelled = false;

		function renderGoogleButton() {
			if (cancelled || !window.google?.accounts?.id || !googleBtnRef.current) return;
			window.google.accounts.id.initialize({
				client_id: GOOGLE_CLIENT_ID,
				callback: (response) => {
					const credential = response.credential;
					if (!credential) return;
					saveAdminToken(credential);
					setIdToken(credential);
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
	}, [admin]);

	async function handlePasswordLogin(e: React.FormEvent) {
		e.preventDefault();
		if (!passwordInput.trim()) return;
		setLoading(true);
		setError(null);
		try {
			const session = await loginAdminWithPassword(passwordInput);
			saveAdminToken(session.token);
			setPasswordInput("");
			setIdToken(session.token);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Senha incorreta.");
			setLoading(false);
		}
	}

	async function handleApprove(id: string) {
		if (!idToken) return;
		setActionId(id);
		setError(null);
		try {
			await approvePendingSubmission(idToken, id);
			setItems((prev) => {
				const next = prev.filter((item) => item.id !== id);
				if (admin) {
					onAdminSessionChangeRef.current(admin, next.length);
				}
				return next;
			});
			onApprovedItem();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Falha ao aprovar item.");
		} finally {
			setActionId(null);
		}
	}

	async function handleReject(id: string) {
		if (!idToken) return;
		setActionId(id);
		setError(null);
		try {
			await rejectPendingSubmission(idToken, id);
			setItems((prev) => {
				const next = prev.filter((item) => item.id !== id);
				if (admin) {
					onAdminSessionChangeRef.current(admin, next.length);
				}
				return next;
			});
		} catch (err) {
			setError(err instanceof Error ? err.message : "Falha ao rejeitar item.");
		} finally {
			setActionId(null);
		}
	}

	async function handleRefreshHighlights() {
		if (!idToken || refreshingHighlights) return;
		setRefreshingHighlights(true);
		setStatusMessage(null);
		setError(null);
		try {
			const res = await triggerRefreshHighlights(idToken);
			const festa = res.albums.festa;
			setStatusMessage(
				festa
					? `Destaques atualizados! (${festa.official} oficiais + ${festa.guest} convidados)`
					: "Destaques atualizados!",
			);
			onApprovedItem();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Erro ao atualizar destaques.");
		} finally {
			setRefreshingHighlights(false);
		}
	}

	function handleLogout() {
		window.google?.accounts?.id?.disableAutoSelect();
		clearSavedAdminToken();
		setIdToken("");
		setAdmin(null);
		setItems([]);
		setError(null);
		onAdminSessionChangeRef.current(null, 0);
	}

	const photosCount = items.filter((item) => item.mediaType === "image").length;
	const videosCount = items.filter((item) => item.mediaType === "video").length;
	const filteredItems = items.filter((item) =>
		mediaFilter === "all" ? true : item.mediaType === mediaFilter,
	);

	const canUseGoogle = Boolean(GOOGLE_CLIENT_ID);
	const canUsePassword = Boolean(health?.passwordAuthConfigured);

	return (
		<div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", background: C.blush }}>
			{/* Sticky header */}
			<header
				style={{
					position: "sticky",
					top: 0,
					zIndex: 30,
					background: "rgba(255, 255, 255, 0.94)",
					backdropFilter: "blur(12px)",
					WebkitBackdropFilter: "blur(12px)",
					borderBottom: `1px solid ${C.pinkLight}`,
					boxShadow: "0 4px 20px rgba(153,20,33,0.06)",
				}}
			>
				<div
					style={{
						maxWidth: 1220,
						margin: "0 auto",
						padding: "14px clamp(16px, 4vw, 32px)",
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 12,
						flexWrap: "wrap",
					}}
				>
					<div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
						<button
							type="button"
							onClick={onBackToGallery}
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: 6,
								padding: "9px 16px",
								borderRadius: 999,
								border: `1.5px solid ${C.pinkLight}`,
								background: C.white,
								color: C.red,
								fontFamily: "'Bree Serif', serif",
								fontSize: 14,
								cursor: "pointer",
							}}
						>
							<ChevronLeftIcon size={17} />
							<span>Voltar para a galeria</span>
						</button>

						<div style={{ display: "flex", alignItems: "center", gap: 10 }}>
							<div
								style={{
									width: 36,
									height: 36,
									borderRadius: "50%",
									background: C.red,
									color: C.white,
									display: "flex",
									alignItems: "center",
									justifyContent: "center",
								}}
							>
								<ShieldIcon size={18} />
							</div>
							<div>
								<h1
									style={{
										fontFamily: "'Bree Serif', serif",
										fontSize: "clamp(1.1rem, 2.5vw, 1.4rem)",
										color: C.black,
										margin: 0,
										lineHeight: 1.15,
									}}
								>
									Pendentes de Moderação
								</h1>
								<p
									style={{
										fontFamily: "system-ui, sans-serif",
										fontSize: 12,
										color: C.muted1,
										margin: 0,
									}}
								>
									{admin
										? `${items.length} ${items.length === 1 ? "item aguardando" : "itens aguardando"} aprovação`
										: "Área restrita do administrador"}
								</p>
							</div>
						</div>
					</div>

					{admin && (
						<div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
							<div
								style={{
									display: "flex",
									alignItems: "center",
									gap: 8,
									padding: "5px 12px 5px 5px",
									borderRadius: 999,
									background: C.pinkSoft,
									border: `1px solid ${C.pinkLight}`,
								}}
							>
								{admin.picture && (
									<img
										src={admin.picture}
										alt={admin.name}
										style={{ width: 28, height: 28, borderRadius: "50%" }}
									/>
								)}
								<span
									style={{
										fontFamily: "system-ui, sans-serif",
										fontSize: 12.5,
										fontWeight: 600,
										color: C.black,
									}}
								>
									{admin.name}
								</span>
							</div>

							<button
								type="button"
								disabled={refreshingHighlights}
								onClick={() => void handleRefreshHighlights()}
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 6,
									padding: "8px 14px",
									borderRadius: 999,
									border: `1.5px solid ${C.sage}`,
									background: "#EAF6F1",
									color: C.sage,
									fontFamily: "system-ui, sans-serif",
									fontSize: 12.5,
									fontWeight: 600,
									cursor: refreshingHighlights ? "wait" : "pointer",
									opacity: refreshingHighlights ? 0.7 : 1,
								}}
							>
								<Sparkle size={14} color={C.sage} />
								<span>
									{refreshingHighlights ? "Atualizando..." : "Atualizar destaques"}
								</span>
							</button>

							<button
								type="button"
								onClick={() => void loadAdminData(idToken)}
								style={{
									display: "inline-flex",
									alignItems: "center",
									gap: 6,
									padding: "8px 14px",
									borderRadius: 999,
									border: `1.5px solid ${C.pinkLight}`,
									background: C.white,
									color: C.red,
									fontFamily: "system-ui, sans-serif",
									fontSize: 12.5,
									fontWeight: 600,
									cursor: "pointer",
								}}
							>
								<RefreshIcon size={14} />
								<span>Atualizar</span>
							</button>

							<button
								type="button"
								onClick={handleLogout}
								style={{
									padding: "8px 14px",
									borderRadius: 999,
									border: `1.5px solid ${C.pinkLight}`,
									background: C.white,
									color: C.muted1,
									fontFamily: "system-ui, sans-serif",
									fontSize: 12.5,
									fontWeight: 600,
									cursor: "pointer",
								}}
							>
								Sair
							</button>
						</div>
					)}
				</div>
			</header>

			{/* Main content */}
			<main
				style={{
					flex: 1,
					width: "100%",
					maxWidth: 1220,
					margin: "0 auto",
					padding: "clamp(24px, 4vw, 44px) clamp(16px, 4vw, 32px) 64px",
				}}
			>
				{statusMessage && (
					<div
						style={{
							marginBottom: 20,
							padding: "13px 18px",
							borderRadius: 14,
							background: "#F2FBF6",
							border: "1.5px solid #A6D9C4",
							color: C.sage,
							fontFamily: "system-ui, sans-serif",
							fontSize: 13.5,
							fontWeight: 600,
						}}
					>
						{statusMessage}
					</div>
				)}

				{error && (
					<div
						style={{
							marginBottom: 20,
							padding: "13px 18px",
							borderRadius: 14,
							background: "#FFF3F4",
							border: "1.5px solid #F0AEB3",
							color: C.red,
							fontFamily: "system-ui, sans-serif",
							fontSize: 13.5,
						}}
					>
						{error}
					</div>
				)}

				{!canUseGoogle && !canUsePassword ? (
					<div
						style={{
							maxWidth: 580,
							margin: "48px auto",
							padding: "32px 26px",
							borderRadius: 24,
							background: C.white,
							border: `2px dashed ${C.pink}`,
							boxShadow: "0 10px 30px rgba(153,20,33,0.06)",
						}}
					>
						<h2
							style={{
								fontFamily: "'Bree Serif', serif",
								fontSize: 22,
								color: C.red,
								margin: "0 0 12px",
								textAlign: "center",
							}}
						>
							Configure o login do administrador
						</h2>
						<p
							style={{
								fontFamily: "system-ui, sans-serif",
								fontSize: 14,
								color: C.muted1,
								lineHeight: 1.65,
								margin: 0,
							}}
						>
							Preencha <code>VITE_GOOGLE_CLIENT_ID</code>, <code>GOOGLE_CLIENT_ID</code> e{" "}
							<code>ADMIN_EMAILS</code> no arquivo <code>.env</code> (ou defina{" "}
							<code>ADMIN_PASSWORD</code>) e reinicie o servidor. Guia completo em{" "}
							<code>docs/GOOGLE_AUTH_SETUP.md</code>.
						</p>
					</div>
				) : !admin ? (
					<div
						className="gallery-fade-up"
						style={{
							maxWidth: 460,
							margin: "48px auto",
							padding: "40px 28px",
							borderRadius: 26,
							background: C.white,
							border: `2px solid ${C.pinkLight}`,
							boxShadow: "0 16px 42px rgba(153,20,33,0.08)",
							display: "flex",
							flexDirection: "column",
							alignItems: "center",
							textAlign: "center",
							gap: 18,
						}}
					>
						<div
							style={{
								width: 60,
								height: 60,
								borderRadius: "50%",
								background: C.pinkSoft,
								color: C.red,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
							}}
						>
							<ShieldIcon size={28} />
						</div>

						<div>
							<h2
								style={{
									fontFamily: "'Bree Serif', serif",
									fontSize: 22,
									color: C.black,
									margin: "0 0 8px",
								}}
							>
								Acesso Administrativo
							</h2>
							<p
								style={{
									fontFamily: "system-ui, sans-serif",
									fontSize: 14,
									color: C.muted1,
									margin: 0,
									lineHeight: 1.6,
								}}
							>
								Entre com uma conta Google autorizada para revisar, aprovar ou
								rejeitar fotos e vídeos enviados pelos convidados.
							</p>
						</div>

						{loading ? (
							<span style={{ fontFamily: "system-ui, sans-serif", fontSize: 13.5, color: C.red }}>
								Verificando credenciais...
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
												padding: "12px 14px",
												borderRadius: 12,
												border: `1.5px solid ${C.pinkLight}`,
												fontFamily: "system-ui, sans-serif",
												fontSize: 14,
												outline: "none",
											}}
										/>
										<button
											type="submit"
											style={{
												padding: "12px 18px",
												borderRadius: 12,
												border: "none",
												background: C.red,
												color: C.white,
												fontFamily: "'Bree Serif', serif",
												fontSize: 14.5,
												cursor: "pointer",
											}}
										>
											Entrar com senha
										</button>
									</form>
								)}
							</>
						)}
					</div>
				) : (
					<>
						{/* Filter bar */}
						<div
							style={{
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								gap: 12,
								flexWrap: "wrap",
								marginBottom: 24,
							}}
						>
							<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
								{(
									[
										{ id: "all", label: `Todos (${items.length})` },
										{ id: "image", label: `Fotos (${photosCount})` },
										{ id: "video", label: `Vídeos (${videosCount})` },
									] as const
								).map((opt) => {
									const active = mediaFilter === opt.id;
									return (
										<button
											key={opt.id}
											type="button"
											onClick={() => setMediaFilter(opt.id)}
											style={{
												padding: "8px 16px",
												borderRadius: 999,
												border: `1.5px solid ${active ? C.red : C.pinkLight}`,
												background: active ? C.red : C.white,
												color: active ? C.white : C.black,
												fontFamily: "'Bree Serif', serif",
												fontSize: 13.5,
												cursor: "pointer",
											}}
										>
											{opt.label}
										</button>
									);
								})}
							</div>
						</div>

						{loading ? (
							<div style={{ textAlign: "center", padding: 48, color: C.muted1 }}>
								Carregando fila de análise...
							</div>
						) : filteredItems.length === 0 ? (
							<div
								className="gallery-fade-up"
								style={{
									maxWidth: 600,
									margin: "24px auto",
									padding: "56px 28px",
									borderRadius: 26,
									background: C.white,
									border: `2px dashed ${C.pink}`,
									textAlign: "center",
								}}
							>
								<div
									style={{
										display: "inline-flex",
										alignItems: "center",
										gap: 10,
										marginBottom: 14,
									}}
								>
									<Sparkle size={18} color={C.pink} />
									<Heart size={20} color={C.sage} />
									<Sparkle size={18} color={C.pink} />
								</div>
								<h2
									style={{
										fontFamily: "'Bree Serif', serif",
										fontSize: 24,
										color: C.sage,
										margin: "0 0 10px",
									}}
								>
									Fila de moderação zerada!
								</h2>
								<p
									style={{
										fontFamily: "system-ui, sans-serif",
										fontSize: 14.5,
										color: C.muted1,
										margin: "0 0 24px",
										lineHeight: 1.6,
									}}
								>
									Nenhuma foto ou vídeo pendente de aprovação no momento.
								</p>
								<button
									type="button"
									onClick={onBackToGallery}
									style={{
										padding: "12px 24px",
										borderRadius: 999,
										border: "none",
										background: C.red,
										color: C.white,
										fontFamily: "'Bree Serif', serif",
										fontSize: 14.5,
										cursor: "pointer",
									}}
								>
									Voltar para a galeria
								</button>
							</div>
						) : (
							<div
								style={{
									display: "grid",
									gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))",
									gap: 22,
								}}
							>
								{filteredItems.map((item) => (
									<PendingModerationCard
										key={item.id}
										item={item}
										idToken={idToken}
										busy={actionId === item.id}
										onApprove={(id) => void handleApprove(id)}
										onReject={(id) => void handleReject(id)}
									/>
								))}
							</div>
						)}
					</>
				)}
			</main>

			<Footer />
		</div>
	);
}
