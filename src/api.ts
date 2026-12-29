/* eslint-disable @typescript-eslint/no-explicit-any */

export enum ContentScriptType {
  MarkdownItPlugin = 'markdownItPlugin',
  CodeMirrorPlugin = 'codeMirrorPlugin',
}

export enum SettingItemType {
  Int = 1,
  String = 2,
  Bool = 3,
  Array = 4,
  Object = 5,
  Button = 6,
}

export interface Command {
  name: string;
  label?: string;
  iconName?: string;
  enabledCondition?: string;
  execute(...args: any[]): Promise<any>;
}

export interface SettingItem {
  value: any;
  type: SettingItemType;
  public: boolean;
  label: string;
  description?: string;
  section?: string;
  isEnum?: boolean;
  options?: Record<string | number, string>;
  advanced?: boolean;
  minimum?: number;
  maximum?: number;
  step?: number;
}

export interface SettingSection {
  label: string;
  iconName?: string;
  description?: string;
  name?: string;
}

export interface DialogResult {
  id: string;
  formData?: Record<string, any>;
}

export interface Toast {
  message: string;
  type?: 'info' | 'success' | 'error';
  duration?: number;
}

export interface OpenDialogOptions {
  properties?: Array<'openFile' | 'openDirectory' | 'multiSelections' | 'createDirectory' | 'promptToCreate'>;
  filters?: Array<{ name: string; extensions: string[] }>;
  title?: string;
  defaultPath?: string;
}

export interface ResourceEntity {
  id: string;
  title: string;
  mime?: string;
  file_extension?: string;
  size?: number;
  updated_time?: number;
}

export interface NoteEntity {
  id: string;
  title: string;
  body?: string;
  parent_id?: string;
}

export interface JoplinApi {
  plugins: {
    register(script: { onStart: () => Promise<void> }): Promise<void>;
  };
  settings: {
    registerSection(name: string, section: SettingSection): Promise<void>;
    registerSettings(settings: Record<string, SettingItem>): Promise<void>;
    values(keys: string[] | string): Promise<Record<string, any>>;
    value(key: string): Promise<any>;
  };
  contentScripts: {
    register(type: ContentScriptType, id: string, scriptPath: string): Promise<void>;
    onMessage(contentScriptId: string, callback: (message: any) => Promise<any>): Promise<void>;
  };
  commands: {
    register(command: Command): Promise<void>;
    execute(name: string, ...args: any[]): Promise<any>;
  };
  data: {
    get(path: string[], query?: any): Promise<any>;
    post(path: string[], query?: any, body?: any, files?: Array<{ path: string }>): Promise<any>;
    put(path: string[], query?: any, body?: any): Promise<any>;
    delete(path: string[], query?: any): Promise<any>;
    resourcePath(resourceId: string): Promise<string>;
  };
  workspace: {
    selectedNoteIds(): Promise<string[]>;
    selectedNote(): Promise<NoteEntity | null>;
  };
  views: {
    dialogs: {
      create(id: string): Promise<string>;
      setHtml(handle: string, html: string): Promise<string>;
      setButtons(handle: string, buttons: Array<{ id: string; title?: string }>): Promise<any>;
      setFitToContent(handle: string, status: boolean): Promise<boolean>;
      open(handle: string): Promise<DialogResult>;
      showMessageBox(message: string): Promise<number>;
      showOpenDialog(options: OpenDialogOptions): Promise<string[] | null>;
      showToast(toast: Toast): Promise<void>;
    };
  };
}

declare const joplin: JoplinApi;

export default joplin;
