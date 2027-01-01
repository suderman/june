;;; june-links.el --- Open June's file links in Emacs -*- lexical-binding: t; -*-

;; Author: Jon Suderman
;; Version: 0.2.0
;; Package-Requires: ((emacs "30.1"))
;; Keywords: files, hypermedia
;; URL: https://github.com/suderman/june

;;; Commentary:
;; Load in interactive Emacs on the desktop and Android.  June's desktop
;; client calls `june-open'; her Android app sends org-protocol://june-open.
;;
;; Links open in June's own frame, named by `june-frame-name', one tab per
;; file, so the frame being edited elsewhere keeps its buffer and layout.
;; An Org link that lands on a heading shows that heading alone: its tab
;; holds an indirect buffer narrowed to the subtree, and the file itself,
;; in any other frame, stays as it was.

;;; Code:

(require 'seq)
(require 'subr-x)
(require 'tab-bar)

(defvar org-protocol-protocol-alist)
(declare-function android-browse-url "term/android-win" (url &optional send))
(declare-function json-encode "json" (object))
(declare-function notmuch-show "notmuch" (thread-id &optional elide-toggle parent-buffer query-context buffer-name))
(declare-function notmuch-search "notmuch" (&optional query oldest-first hide-excluded target-thread target-line no-display))
(declare-function org-at-heading-p "org" (&optional ignored))
(declare-function org-element-context "org-element" (&optional element))
(declare-function org-element-property "org-element-ast" (property node))
(declare-function org-entry-get "org" (pom property &optional inherit literal-nil))
(declare-function org-fold-hide-subtree "org-fold" ())
(declare-function org-fold-show-children "org-fold" (&optional level))
(declare-function org-fold-show-entry "org-fold" (&optional hide-drawers))
(declare-function org-id-find "org-id" (id &optional markerp))
(declare-function org-link-search "ol" (s &optional avoid-pos stealth))
(declare-function org-narrow-to-subtree "org" (&optional element))

(defgroup june-links nil "Open file links from June." :group 'org-link)

(defcustom june-host (system-name)
  "Host where June runs, whose files her links name."
  :type 'string
  :group 'june-links)

(defcustom june-frame-name "June Emacs"
  "Name of the frame June's links open in, which is also its window title.
A window manager can place that frame by its title, which June's desktop
client focuses; it differs from June's own window, titled June.  Nil
opens links in the selected frame instead."
  :type '(choice (string :tag "Frame name") (const :tag "Selected frame" nil))
  :group 'june-links)

(defvar-local june--indirect nil
  "Non-nil in an indirect buffer `june-open' made for its frame.")

(defun june--file (path)
  "The file to visit for PATH from a link June wrote.
A file that is here at that path opens here, as one Syncthing keeps the
same on every device does; any other is a file on `june-host', over
TRAMP from other devices (Jon, 2026-12-10: no tree is assumed local)."
  (let ((local (expand-file-name path)))
    (cond ((string= (system-name) june-host) local)
          ((file-exists-p local) local)
          (t (concat "/ssh:" june-host ":" path)))))

(defun june--search (search)
  "Move point to SEARCH as an Org file link finds it.
A number is a line; anything else goes to `org-link-search'."
  (when (and search (not (string-empty-p search)))
    (if (string-match-p "\\`[0-9]+\\'" search)
        (progn (goto-char (point-min))
               (forward-line (1- (string-to-number search))))
      (require 'org)
      (org-link-search search))))

(defun june--frame (&optional new)
  "June's frame, made the first time a link opens on a graphical display.
With NEW, always a new one.  Without a graphical display, or with
`june-frame-name' nil, the selected frame."
  (or (unless new
        (when-let* ((name june-frame-name)
                    (frame (seq-find (lambda (frame) (frame-parameter frame 'june))
                                     (frame-list))))
          (unless (equal (frame-parameter frame 'name) name)
            (set-frame-parameter frame 'name name))
          frame))
      (let ((shown (if (display-graphic-p)
                       (selected-frame)
                     (seq-find (lambda (frame)
                                 (and (display-graphic-p frame)
                                      (not (frame-parameter frame 'june))))
                               (frame-list)))))
        (if (and june-frame-name shown)
            (with-selected-frame shown
              (let ((frame (make-frame `((name . ,june-frame-name) (june . t)))))
                ;; Its first tab is the one the first link renames.
                (set-frame-parameter frame 'june-fresh t)
                frame))
          (selected-frame)))))

(defun june--tab (name)
  "Show the tab NAME in the selected frame, making it when missing.
A fresh June frame's only tab becomes NAME."
  (cond ((frame-parameter nil 'june-fresh)
         (set-frame-parameter nil 'june-fresh nil)
         (tab-bar-rename-tab name))
        ((tab-bar--tab-index-by-name name)
         (tab-bar-select-tab-by-name name))
        (t (tab-bar-new-tab)
           (tab-bar-rename-tab name))))

(defun june--heading-p ()
  "Non-nil when point is on an Org heading line."
  (and (derived-mode-p 'org-mode)
       (save-excursion (forward-line 0) (org-at-heading-p))))

(defun june--indirect (base)
  "June's indirect buffer on BASE, made when missing."
  (let ((name (format "%s [June]" (buffer-name base))))
    (or (let ((buffer (get-buffer name)))
          (and buffer (eq (buffer-base-buffer buffer) base) buffer))
        (with-current-buffer (make-indirect-buffer base name t)
          (setq june--indirect t)
          (current-buffer)))))

;; The buffer to show for a link, prepared without a window, so that
;; Android can show it in a frame made later.
(defun june--prepare (buffer search)
  "The buffer to show for SEARCH in BUFFER, with its point there.
A heading narrows an indirect buffer to its subtree, showing the entry
and its child headings as one TAB on the folded heading does.  Anything
else is BUFFER itself, at SEARCH."
  (let ((heading (with-current-buffer buffer
                   (save-restriction
                     (widen)
                     (save-excursion
                       (june--search search)
                       (and (not (string-empty-p (or search "")))
                            (june--heading-p)
                            (point)))))))
    (if (not heading)
        (with-current-buffer buffer
          (june--search search)
          buffer)
      (with-current-buffer (june--indirect buffer)
        (widen)
        (goto-char heading)
        (org-narrow-to-subtree)
        (org-fold-hide-subtree)
        (org-fold-show-entry)
        (org-fold-show-children)
        (goto-char (point-min))
        (current-buffer)))))

(defun june--show (buffer)
  "Show BUFFER in the selected window at BUFFER's point."
  (let ((point (with-current-buffer buffer (point))))
    (switch-to-buffer buffer)
    (goto-char point)))

(defun june--tab-name (buffer)
  "The tab for BUFFER's file: notes.org<june> is the tab notes<june>."
  (replace-regexp-in-string "\\.org\\(<\\|\\'\\)" "\\1" (buffer-name buffer)))

;;;###autoload
(defun june-frame-p (&optional frame)
  "Non-nil when FRAME, or the selected frame, is June's.
That is her GUI frame, or the terminal frame her clients show."
  (or (frame-parameter frame 'june) (frame-parameter frame 'june-terminal)))

(defconst june-leave-sequence "\e]6973;leave\a"
  "What June's terminal frame writes to go back to June: a private OSC.
Her desktop and phone clients watch their terminal stream for it and go
back to the task sheet; any other terminal ignores it.")

(defconst june-preview-extensions
  '("png" "jpg" "jpeg" "gif" "webp" "svg"
    "mp4" "m4v" "webm" "mov" "mkv"
    "mp3" "m4a" "ogg" "opus" "wav" "flac"
    "pdf")
  "File extensions June's media server and taskbar previewer handle.")

;;;###autoload
(defun june-preview-media-p (path)
  "Non-nil when PATH names a media file June can preview in her taskbar."
  (and (stringp path)
       (not (string-empty-p path))
       (not (file-directory-p path))
       (let ((ext (file-name-extension path)))
         (and ext (member (downcase ext) june-preview-extensions) t))))

(defun june-preview-sequence (path)
  "Return the private OSC 6973 sequence that previews PATH in June's taskbar."
  (require 'url-util)
  (let* ((remote (file-remote-p path))
         (host (and remote (file-remote-p path 'host)))
         (local (if remote
                    (file-remote-p path 'localname)
                  (expand-file-name path)))
         (encoded (url-hexify-string (encode-coding-string local 'utf-8))))
    (format "\e]6973;preview;%s\a"
            (if (and host (not (string-empty-p host)))
                (concat "@" host ":" encoded)
              encoded))))

(defun june--path-at-point ()
  "Return a file path at point in Dired, Org, or the current buffer, or nil."
  (cond
   ((derived-mode-p 'dired-mode 'dirvish-directory-view-mode)
    (and (fboundp 'dired-get-file-for-visit) (dired-get-file-for-visit)))
   ((derived-mode-p 'org-mode)
    (let* ((ctx (and (fboundp 'org-element-context) (org-element-context)))
           (type (and (eq (car-safe ctx) 'link)
                      (org-element-property :type ctx)))
           (raw (and type (org-element-property :path ctx))))
      (cond
       ((and (equal type "file") raw) (expand-file-name raw))
       ((and (equal type "attachment") raw (fboundp 'org-attach-expand))
        (org-attach-expand raw)))))
   (t
    (let ((candidate (and (fboundp 'thing-at-point) (thing-at-point 'filename t))))
      (cond
       ((and candidate (file-exists-p candidate)) (expand-file-name candidate))
       (buffer-file-name buffer-file-name))))))

;;;###autoload
(defun june-preview (&optional path)
  "Preview PATH in June's upper taskbar from her terminal frame.
Without PATH, use the file at point in Dired or Org, or prompt."
  (interactive)
  (let ((target (or path
                    (june--path-at-point)
                    (read-file-name "Preview media in June: " nil nil t))))
    (unless (frame-parameter nil 'june-terminal)
      (user-error "Not in June's terminal frame"))
    (unless (june-preview-media-p target)
      (user-error "Not a media file June previews: %s" target))
    (send-string-to-terminal (june-preview-sequence target))
    (message "Previewing %s in June" (file-name-nondirectory target))
    t))

(defcustom june-remote-hosts '("kit" "cog" "bot")
  "Hosts checked over SSH when an Org file link is missing on this machine.
Link descriptions like \"kit: Mobile\" and the heading's :HOST: property
are tried first."
  :type '(repeat string)
  :group 'june-links)

(defconst june-evidence-re
  "\\.local/share/recall/[^/]+/data/normalized/[0-9]\\{4\\}/[0-9]\\{4\\}-[0-9]\\{2\\}-[0-9]\\{2\\}\\.jsonl\\'"
  "Normalized Recall export path that June previews as evidence.")

(defun june-evidence-link-p (path line)
  "Non-nil when PATH and numeric LINE cite a Recall evidence message."
  (and (stringp path)
       (integerp line) (> line 0)
       (string-match-p june-evidence-re (expand-file-name path))
       t))

(defun june-evidence-sequence (path line)
  "Return the private OSC 6973 sequence that previews Recall evidence in June."
  (require 'url-util)
  (let ((encoded (url-hexify-string
                  (encode-coding-string (expand-file-name path) 'utf-8))))
    (format "\e]6973;evidence;%d;%s\a" line encoded)))

(defun june--local-hostname ()
  "Short hostname of this machine."
  (car (split-string (system-name) "\\.")))

(defun june--link-host-hints ()
  "Return candidate remote host names hinted by the Org link or heading at point."
  (let (hints)
    (when (derived-mode-p 'org-mode)
      (let ((ctx (ignore-errors (org-element-context))))
        (when (eq (car-safe ctx) 'link)
          (let ((cbeg (org-element-property :contents-begin ctx))
                (cend (org-element-property :contents-end ctx)))
            (when (and cbeg cend (< cbeg cend))
              (let ((desc (string-trim (buffer-substring-no-properties cbeg cend))))
                (when (string-match "\\`\\([a-z0-9-]+\\):" desc)
                  (push (match-string 1 desc) hints)))))))
      (let ((prop (ignore-errors (org-entry-get nil "HOST" t))))
        (when (and (stringp prop) (string-match-p "\\`[a-z0-9-]+\\'" prop))
          (push prop hints))))
    (let ((self (june--local-hostname))
          (out nil))
      (dolist (h (append (nreverse hints) june-remote-hosts))
        (when (and (stringp h) (not (string-empty-p h))
                   (not (equal h self))
                   (not (member h out)))
          (push h out)))
      (nreverse out))))

(defun june--remote-file-exists-p (host path)
  "Return non-nil when PATH exists on HOST via non-interactive SSH."
  (and (executable-find "ssh")
       (eq 0 (call-process
              "ssh" nil nil nil
              "-o" "BatchMode=yes"
              "-o" "ConnectTimeout=2"
              "-o" "ControlMaster=auto"
              "-o" "ControlPersist=60"
              "-o" (format "ControlPath=%s"
                           (expand-file-name "ssh-june-%%r@%%h:%%p"
                                             temporary-file-directory))
              host
              (format "test -e %s" (shell-quote-argument path))))))

(defun june--resolve-remote-file (path)
  "When local PATH is missing here, return a TRAMP path on a host that has it."
  (when (and (stringp path)
             (not (string-empty-p path))
             (not (file-remote-p path)))
    (let ((expanded (expand-file-name path)))
      (unless (file-exists-p expanded)
        (catch 'found
          (dolist (host (june--link-host-hints))
            (when (june--remote-file-exists-p host expanded)
              (throw 'found (format "/ssh:%s:%s" host expanded)))))))))

(defun june--org-open-file-preview (orig-fn path &optional in-emacs line search)
  "Route media, Recall evidence, and remote files opened from Org."
  (let ((num-line (cond ((integerp line) line)
                        ((and (stringp line) (string-match-p "\\`[0-9]+\\'" line))
                         (string-to-number line)))))
    (cond
     ((and (frame-parameter nil 'june-terminal)
           (not (memq in-emacs '(emacs system)))
           (not (equal in-emacs '(4)))
           (june-evidence-link-p path num-line))
      (send-string-to-terminal (june-evidence-sequence path num-line))
      (message "Previewing Recall evidence in June")
      t)
     ((and (frame-parameter nil 'june-terminal)
           (not (memq in-emacs '(emacs system)))
           (not (equal in-emacs '(4)))
           (june-preview-media-p path))
      (june-preview path))
     (t
      (let ((remote (and (not (equal in-emacs '(4)))
                         (june--resolve-remote-file path))))
        (if remote
            (progn
              (message "Opening %s via %s" (file-name-nondirectory path) remote)
              (funcall orig-fn remote in-emacs line search))
          (funcall orig-fn path in-emacs line search)))))))

(defun june--dired-find-file-preview (orig-fn &rest args)
  "Route media files opened from Dired in June's terminal frame to June."
  (let ((file (and (frame-parameter nil 'june-terminal)
                   (not current-prefix-arg)
                   (fboundp 'dired-get-file-for-visit)
                   (ignore-errors (dired-get-file-for-visit)))))
    (if (and file (june-preview-media-p file))
        (june-preview file)
      (apply orig-fn args))))

(defun june--find-file-preview (orig-fn filename &optional wildcards)
  "Route interactive media `find-file' in June's terminal frame to June."
  (if (and (called-interactively-p 'any)
           (frame-parameter nil 'june-terminal)
           (not current-prefix-arg)
           (june-preview-media-p filename)
           (file-exists-p filename))
      (june-preview filename)
    (funcall orig-fn filename wildcards)))

(with-eval-after-load 'org
  (advice-add 'org-open-file :around #'june--org-open-file-preview))
(with-eval-after-load 'dired
  (advice-add 'dired-find-file :around #'june--dired-find-file-preview))
(advice-add 'find-file :around #'june--find-file-preview)

;;;###autoload
(defun june-leave ()
  "Go back to June from her frame.
On the desktop, hide the frame, uncovering June's window; her next link
shows it again with its tabs.  On Android, open June's app as it was."
  (interactive)
  (cond ((frame-parameter nil 'june-terminal)
         (send-string-to-terminal june-leave-sequence))
        ((featurep 'android)
         (android-browse-url "june://back"))
        (t (make-frame-invisible nil t))))

(defvar-keymap june-back-mode-map
  :doc "Back, the phone's back gesture, goes back to June from her frame.
Anywhere else, and in the minibuffer, it does what it otherwise does."
  "<XF86Back>" `(menu-item "" june-leave
                           :filter ,(lambda (command)
                                      (and (june-frame-p) (not (minibufferp))
                                           command))))

(define-minor-mode june-back-mode
  "Let Back in June's frame go back to June, as `june-leave' does.
On Android, Back is the phone's back gesture, which needs no keyboard.
June turns it on there when she first opens a link."
  :global t
  :group 'june-links)

(defvar june--replacing nil
  "Non-nil while a new June frame replaces the old one on Android.")

(defvar june--tabs nil
  "The tabs of June's frame on Android, oldest first, as (NAME . BUFFER).")

(defcustom june-android-delay 0.5
  "Seconds to wait on Android before showing June's frame.
A window started while Emacs still answers the link opens behind the
one the link brought forward, so the frame is made after that."
  :type 'number
  :group 'june-links)

(defun june--visit-file (path)
  "Visit PATH without interactive prompts that would block `emacsclient'.
Passing NOWARN lets Emacs match `buffer-read-only' to disk and skip
supersession/auto-save confirmation; symlinks and large files open
without waiting for a `y-or-n-p' answer in a hidden terminal."
  (let ((vc-follow-symlinks t)
        (large-file-warning-threshold nil))
    (find-file-noselect (june--file path) t)))

;;;###autoload
(defun june-open (path &optional search)
  "Open PATH from a link June wrote, then find SEARCH as an Org file link does.
A file that is here at that path opens here; any other is a file on
`june-host', opened over TRAMP from other devices, including Android.  SEARCH is a heading (*Heading), custom ID (#id),
line number, or text; nothing in it is evaluated.

The file opens in June's frame (see `june-frame-name') in a tab of its
own.  A search that lands on an Org heading narrows to that heading in
an indirect buffer, so the file shown in other frames is not narrowed."
  (let* ((base (june--visit-file path))
         (buffer (june--prepare base search))
         (name (june--tab-name base)))
    (if (and (featurep 'android) june-frame-name)
        (progn
          (setf (alist-get name june--tabs nil 'remove #'equal) nil)
          (setq june--tabs (append june--tabs (list (cons name buffer))))
          (june-back-mode)
          (run-at-time june-android-delay nil #'june--android-show name))
      (let ((frame (june--frame)))
        ;; `june-leave' hides it.
        (unless (frame-visible-p frame)
          (make-frame-visible frame))
        (select-frame frame)
        (when (frame-parameter frame 'june)
          (june--tab name))
        (june--show buffer)
        (select-frame-set-input-focus frame)))
    nil))

;; June's terminal: on June's host, her daemon keeps a terminal running
;; emacsclient -t on an Emacs daemon of its own, which her desktop and phone
;; clients show in their embedded terminal.  Links open in that frame.
(defun june--terminal-frame ()
  "The terminal frame June's links open in: the one marked as hers, else
the newest frame on a terminal device; nil when there is none."
  (let ((frames (seq-filter (lambda (frame)
                              (and (frame-live-p frame)
                                   (eq (framep frame) t)
                                   (not (equal (terminal-name (frame-terminal frame))
                                               "initial_terminal"))))
                            (frame-list))))
    (or (seq-find (lambda (frame) (frame-parameter frame 'june-terminal)) frames)
        (car frames))))

;; The editor toolbar's keypad and search must run from the terminal's own command loop, since Meow's keypad
;; and isearch read the keys that follow: run from June's daemon, they would return at once. So their buttons
;; send private escape sequences, which the terminal decodes to these events.
(defconst june--terminal-tool-keys
  '(("\e[9001~" . june-keypad) ("\e[9002~" . june-search))
  "Escape sequences June's editor toolbar sends, and the events they decode to.")

(defun june-keypad ()
  "Open Meow's keypad as the toolbar's keypad button does: Jon's toolbar's
own command when it is there (keys described at once), else `meow-keypad'."
  (interactive)
  (let ((command (seq-find #'commandp '(suderman/tool-bar-keypad meow-keypad))))
    (if command (call-interactively command) (user-error "No Meow keypad here"))))

(defun june-search ()
  "Search the buffer as the toolbar's search button does: Meow's purrsist
isearch when it is there, else `isearch-forward'."
  (interactive)
  (call-interactively (or (seq-find #'commandp '(meow-purrsist-isearch)) #'isearch-forward)))

(global-set-key [june-keypad] #'june-keypad)
(global-set-key [june-search] #'june-search)

(defun june--terminal-keys (frame)
  "Decode the editor toolbar's escape sequences on FRAME's terminal."
  (with-selected-frame frame
    (dolist (key june--terminal-tool-keys)
      (define-key input-decode-map (car key) (vector (cdr key))))))

;;;###autoload
(defun june-open-terminal (path &optional search)
  "Open PATH at SEARCH as `june-open' does, in June's terminal frame.
A heading shows narrowed in an indirect buffer.  The frame makes no tabs:
June's clients list its buffers to switch between (Jon, 2026-12-10,
`june-terminal-buffers').  With PATH nil, only make sure the frame is there, as
June's Editor tab asks.  Signal an error when no terminal frame is open
yet, so June's daemon can wait for the one it started."
  (let ((frame (or (june--terminal-frame)
                   (user-error "No terminal frame for June's links yet"))))
    (unless (frame-parameter frame 'june-terminal)
      (set-frame-parameter frame 'june-terminal t))
    (june--terminal-keys frame)
    (when path
      (let* ((base (june--visit-file path))
             (buffer (june--prepare base search)))
        (with-selected-frame frame
          (june--show buffer))
        (redisplay t)))
    nil))

(defun june--id-place (id)
  "Where the Org heading with ID is, as (PATH . LINE) for `june-open'.
An id: link names a heading rather than a file; Org finds it."
  (require 'org-id)
  (let ((marker (or (org-id-find id t)
                    (user-error "No Org heading has ID %s" id))))
    (prog1 (with-current-buffer (marker-buffer marker)
             (cons (abbreviate-file-name
                    (buffer-file-name (or (buffer-base-buffer) (current-buffer))))
                   (save-restriction
                     (widen)
                     (number-to-string (line-number-at-pos marker)))))
      (set-marker marker nil))))

(defun june--buffer-row (buffer current)
  "BUFFER as a row of `june-terminal-buffers', CURRENT the one on show."
  (let ((file (buffer-file-name (or (buffer-base-buffer buffer) buffer))))
    (list (cons 'name (buffer-name buffer))
          (cons 'file (if file (abbreviate-file-name file) ""))
          (cons 'modified (if (and file (buffer-modified-p (or (buffer-base-buffer buffer) buffer))) t :json-false))
          (cons 'current (if (eq buffer current) t :json-false)))))

;; Jon, 2027-01-01: a list ordered by use moved each buffer as he pressed it.
(defvar june--buffer-seats (make-hash-table :test 'eq :weakness 'key)
  "When each buffer first came on the clients' list, as a count.")
(defvar june--buffer-seat 0 "The last count given in `june--buffer-seats'.")

(defun june--seated (buffers)
  "BUFFERS, most recent first, in the order they came on the list, newest first.
Showing a buffer never moves it; only a new one goes on top."
  (dolist (buffer (reverse buffers))
    (unless (gethash buffer june--buffer-seats)
      (puthash buffer (setq june--buffer-seat (1+ june--buffer-seat)) june--buffer-seats)))
  (sort (copy-sequence buffers)
        (lambda (a b) (> (gethash a june--buffer-seats) (gethash b june--buffer-seats)))))

;;;###autoload
(defun june-terminal-buffers (&optional switch save)
  "The buffers of June's terminal frame as JSON, for her clients' buffer list.
Each has its name, file, whether it has unsaved changes, and whether it is
the one on show; the newest on the list first (`june--seated'), leaving out
hidden buffers and, but for the one on show, those named like *Messages*.
With SWITCH, the buffer of that name is shown first; with SAVE, the
buffer on show is saved first."
  (require 'json)
  (let ((frame (or (june--terminal-frame)
                   (user-error "No terminal frame for June's links yet"))))
    (when switch
      (let ((buffer (or (get-buffer switch) (user-error "No buffer called %s" switch))))
        (with-selected-frame frame
          (june--show buffer))
        (redisplay t)))
    (when save
      (with-current-buffer (window-buffer (frame-selected-window frame))
        (when (and (buffer-file-name (or (buffer-base-buffer) (current-buffer))) (buffer-modified-p))
          (save-buffer))))
    (let* ((current (window-buffer (frame-selected-window frame)))
           (shown (seq-filter (lambda (buffer)
                                (let ((name (buffer-name buffer)))
                                  (and name
                                       (not (string-prefix-p " " name))
                                       (or (eq buffer current) (not (string-prefix-p "*" name))))))
                              (buffer-list frame))))
      (json-encode (vconcat (mapcar (lambda (buffer) (june--buffer-row buffer current))
                                    (june--seated (seq-take shown 80))))))))

(defconst june-terminal-commands
  '(("previous" previous-buffer)
    ("next" next-buffer)
    ("buffers" suderman/ibuffer-toggle ibuffer)
    ("files" suderman/dirvish dirvish dired-jump))
  "The commands June's editor toolbar may run in her terminal frame, by name.
Each name runs the first of its commands that is defined, so a config's own
IBuffer toggle or Dirvish comes first and Emacs's own stands in without it.")

;;;###autoload
(defun june-terminal-command (name)
  "Run the toolbar command NAME (see `june-terminal-commands') in June's
terminal frame, then return its buffers as `june-terminal-buffers' does.
Only those names run; anything else is refused."
  (let* ((frame (or (june--terminal-frame)
                    (user-error "No terminal frame for June's links yet")))
         (command (or (seq-find #'commandp (cdr (assoc name june-terminal-commands)))
                      (user-error "No toolbar command called %s" name))))
    (with-selected-frame frame
      (with-selected-window (frame-selected-window frame)
        (call-interactively command)))
    (redisplay t)
    (june-terminal-buffers)))

;;;###autoload
(defun june-open-terminal-id (id)
  "Open the Org heading with ID in June's terminal frame, as a file link opens."
  (let ((place (june--id-place id)))
    (june-open-terminal (car place) (cdr place))))

;;;###autoload
(defun june-open-id (id)
  "Open the Org heading with ID in June's frame, as `june-open' opens a file link."
  (let ((place (june--id-place id)))
    (june-open (car place) (cdr place))))

(defun june--open-notmuch (query &optional search)
  "Open notmuch QUERY in the selected window.
Uses `notmuch-search' when SEARCH is non-nil, else `notmuch-show'."
  (unless (or (fboundp (if search 'notmuch-search 'notmuch-show))
              (require 'notmuch nil t))
    (user-error "Notmuch is not available in this Emacs"))
  (if search
      (notmuch-search query)
    (notmuch-show query)))

;;;###autoload
(defun june-open-terminal-notmuch (query &optional search)
  "Open a notmuch: or notmuch-search: link in June's terminal frame."
  (let ((frame (or (june--terminal-frame)
                   (user-error "No terminal frame for June's links yet"))))
    (unless (frame-parameter frame 'june-terminal)
      (set-frame-parameter frame 'june-terminal t))
    (june--terminal-keys frame)
    (with-selected-frame frame
      (with-selected-window (frame-selected-window frame)
        (june--open-notmuch query search)))
    (redisplay t)
    nil))

;;;###autoload
(defun june-open-notmuch (query &optional search)
  "Open a notmuch: or notmuch-search: link in June's frame."
  (let ((frame (june--frame)))
    (unless (frame-visible-p frame)
      (make-frame-visible frame))
    (select-frame frame)
    (with-selected-window (frame-selected-window frame)
      (june--open-notmuch query search))
    (select-frame-set-input-focus frame))
  nil)

(defun june--android-show (name)
  "Show June's tabs in a new frame on Android, with the tab NAME selected.
Raising a frame does nothing there, and the link's intent brings forward
Emacs's first window, so an old June frame cannot be brought back.  A new
frame starts an activity in a task of its own, which Android puts in
front; the old frame, whose window may already have ended, is deleted."
  (setq june--tabs (seq-filter (lambda (tab) (buffer-live-p (cdr tab))) june--tabs))
  (let ((old (seq-filter (lambda (frame) (frame-parameter frame 'june)) (frame-list)))
        (frame (june--frame t)))
    (select-frame frame)
    (dolist (tab june--tabs)
      (june--tab (car tab))
      (june--show (cdr tab)))
    (june--tab name)
    (let ((june--replacing t))
      (dolist (frame old)
        (when (frame-live-p frame) (delete-frame frame t))))
    (select-frame-set-input-focus frame)))

(defun june--forget-frame (frame)
  "Kill the indirect buffers June made when her FRAME closes.
Their text is the file's, so nothing is lost."
  (when (and (frame-parameter frame 'june) (not june--replacing))
    (setq june--tabs nil)
    (dolist (buffer (buffer-list))
      (when (and (buffer-local-value 'june--indirect buffer)
                 (not (seq-some (lambda (window)
                                  (not (eq (window-frame window) frame)))
                                (get-buffer-window-list buffer nil t))))
        (kill-buffer buffer)))))

(add-hook 'delete-frame-functions #'june--forget-frame)

;;;###autoload
(defun june-org-protocol (info)
  "Open the file in org-protocol INFO, from June's Android app.
INFO has :path and an optional :search, as `june-open' takes them."
  (june-open (plist-get info :path) (plist-get info :search))
  nil)

(with-eval-after-load 'org-protocol
  (add-to-list 'org-protocol-protocol-alist
               '("june-open" :protocol "june-open"
                 :function june-org-protocol)))

;; Android passes protocol links to the server before visiting any file.
(when (featurep 'android)
  (require 'org-protocol))

(provide 'june-links)
;;; june-links.el ends here
