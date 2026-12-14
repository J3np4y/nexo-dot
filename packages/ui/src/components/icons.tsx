import {
	ArrowUp,
	Ellipsis,
	KeyRound,
	type LucideIcon,
	Maximize2,
	MessagesSquare,
	Mic,
	Minimize2,
	Minus,
	Paperclip,
	Plug,
	Plus,
	Settings,
	SlidersVertical,
	Trash2,
	Volume2,
	VolumeX,
} from "lucide-react";

/** The header icon set (lucide, the Nexo stack): 18 px, drawn in the button's text color. */
function icon(Glyph: LucideIcon) {
	return function HeaderIcon() {
		return <Glyph size={18} strokeWidth={1.8} aria-hidden="true" focusable="false" />;
	};
}

export const ConversationsIcon = icon(MessagesSquare);
export const AccountsIcon = icon(KeyRound);
export const ConnectorsIcon = icon(Plug);
export const ProfilesIcon = icon(SlidersVertical);
export const PlusIcon = icon(Plus);
export const SendIcon = icon(ArrowUp);
export const MicIcon = icon(Mic);
export const PaperclipIcon = icon(Paperclip);
export const SpeakerIcon = icon(Volume2);
export const SpeakerOffIcon = icon(VolumeX);
export const TrashIcon = icon(Trash2);
export const MoreIcon = icon(Ellipsis);
export const MinusIcon = icon(Minus);
export const ExpandIcon = icon(Maximize2);
export const CollapseIcon = icon(Minimize2);
export const SettingsIcon = icon(Settings);

/** The Nexo Dot glyph (the app's favicon drawing, docs/brand/nexo-dot-glyph.svg): who the user is talking to. */
export function DotGlyph() {
	return (
		<svg
			className="dot-glyph"
			width="18"
			height="18"
			viewBox="0 0 18 18"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.25"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			focusable="false"
		>
			<path d="M3 3.5L15 3.5Q16.5 3.5 16.5 5L16.5 13Q16.5 14.5 15 14.5L3 14.5Q1.5 14.5 1.5 13L1.5 5Q1.5 3.5 3 3.5" />
			<path d="M5 7.5L8 9.5L5 11.5" />
			<path d="M9.5 11.5L13 11.5" />
		</svg>
	);
}
