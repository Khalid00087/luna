export type MouseButton = 'left' | 'right' | 'middle';

export type SpecialKey =
  | 'Enter'
  | 'Backspace'
  | 'Tab'
  | 'Escape'
  | 'Space'
  | 'Delete'
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Home'
  | 'End'
  | 'PageUp'
  | 'PageDown'
  | 'Meta'
  | 'VolumeUp'
  | 'VolumeDown'
  | 'VolumeMute'
  | 'MediaPlayPause';

export type ShortcutId =
  | 'copy'
  | 'paste'
  | 'cut'
  | 'undo'
  | 'selectAll'
  | 'altTab'
  | 'showDesktop'
  | 'taskView'
  | 'closeWindow'
  | 'find'
  | 'refresh';

export type RemoteInputEvent =
  | { type: 'input:mouse-move'; dx: number; dy: number }
  | { type: 'input:mouse-abs'; x: number; y: number }
  | { type: 'input:mouse-click'; button: MouseButton; double?: boolean; x?: number; y?: number }
  | { type: 'input:mouse-down'; button: MouseButton }
  | { type: 'input:mouse-up'; button: MouseButton }
  | { type: 'input:scroll'; dx: number; dy: number }
  | { type: 'input:key'; key: SpecialKey }
  | { type: 'input:text'; text: string }
  | { type: 'input:shortcut'; shortcut: ShortcutId };

export interface RoomStatus {
  code: string;
  hostOnline: boolean;
  phoneOnline: boolean;
  agentOnline: boolean;
  screenSharing: boolean;
  pinRequired: boolean;
  screenWidth: number;
  screenHeight: number;
}

export type ClientToServerMessage =
  | { type: 'host:create'; pin?: string; preferredCode?: string }
  | { type: 'host:update-pin'; pin: string }
  | { type: 'host:screen-state'; sharing: boolean; width?: number; height?: number }
  | { type: 'phone:join'; code: string; pin?: string }
  | { type: 'agent:join'; code: string; token: string }
  | { type: 'rtc:offer'; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:answer'; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:ice'; candidate: RTCIceCandidateInit }
  | { type: 'rtc:request-offer' }
  | { type: 'rtc:frame'; dataUrl: string; width: number; height: number }
  | RemoteInputEvent;

export type ServerToClientMessage =
  | { type: 'host:created'; code: string; agentToken: string; hostSecret: string; status: RoomStatus }
  | { type: 'phone:joined'; status: RoomStatus }
  | { type: 'agent:joined'; code: string }
  | { type: 'room:status'; status: RoomStatus }
  | { type: 'room:error'; message: string; needsPin?: boolean }
  | { type: 'rtc:offer'; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:answer'; sdp: RTCSessionDescriptionInit }
  | { type: 'rtc:ice'; candidate: RTCIceCandidateInit }
  | { type: 'rtc:request-offer' }
  | { type: 'rtc:frame'; dataUrl: string; width: number; height: number }
  | RemoteInputEvent;
