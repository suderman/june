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

(require 'org)
(require 'seq)
(require 'subr-x)
(require 'tab-bar)

(defvar org-protocol-protocol-alist)

(defgroup june-links nil "Open file links from June." :group 'org-link)

(defcustom june-host (system-name)
  "Host where June runs, whose files her links name outside ~/org."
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
~/org is the same tree on every device, so its files open here.  Any
other path is a file on `june-host', over TRAMP from other devices."
  (let ((org (file-name-as-directory (expand-file-name "~/org")))
        (local (expand-file-name path)))
    (cond ((file-in-directory-p local org) local)
          ((string= (system-name) june-host) local)
          (t (concat "/ssh:" june-host ":" path)))))

(defun june--search (search)
  "Move point to SEARCH as an Org file link finds it.
A number is a line; anything else goes to `org-link-search'."
  (when (and search (not (string-empty-p search)))
    (if (string-match-p "\\`[0-9]+\\'" search)
        (progn (goto-char (point-min))
               (forward-line (1- (string-to-number search))))
      (org-link-search search))))

(defun june--frame ()
  "June's frame, made the first time a link opens on a graphical display.
Without one, or with `june-frame-name' nil, the selected frame."
  (or (when-let* ((name june-frame-name)
                  (frame (seq-find (lambda (frame) (frame-parameter frame 'june))
                                   (frame-list))))
        (unless (equal (frame-parameter frame 'name) name)
          (set-frame-parameter frame 'name name))
        frame)
      (let ((shown (if (display-graphic-p)
                       (selected-frame)
                     (seq-find #'display-graphic-p (frame-list)))))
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

(defun june--show (buffer search)
  "Show BUFFER in the selected window at SEARCH, alone when it is a heading.
A heading narrows an indirect buffer to its subtree, showing the entry
and its child headings as one TAB on the folded heading does.  Anything
else shows BUFFER itself, at SEARCH."
  (let ((heading (with-current-buffer buffer
                   (save-restriction
                     (widen)
                     (save-excursion
                       (june--search search)
                       (and (not (string-empty-p (or search "")))
                            (june--heading-p)
                            (point)))))))
    (if (not heading)
        (progn (switch-to-buffer buffer)
               (june--search search))
      (switch-to-buffer (june--indirect buffer))
      (widen)
      (goto-char heading)
      (org-narrow-to-subtree)
      (org-fold-hide-subtree)
      (org-fold-show-entry)
      (org-fold-show-children)
      (goto-char (point-min)))))

(defun june-open (path &optional search)
  "Open PATH from a link June wrote, then find SEARCH as an Org file link does.
~/org is the same tree on every device, so its files open here.  Any other
path is a file on `june-host', opened over TRAMP from other devices,
including Android.  SEARCH is a heading (*Heading), custom ID (#id),
line number, or text; nothing in it is evaluated.

The file opens in June's frame (see `june-frame-name') in a tab of its
own.  A search that lands on an Org heading narrows to that heading in
an indirect buffer, so the file shown in other frames is not narrowed."
  (let* ((buffer (find-file-noselect (june--file path)))
         (frame (june--frame)))
    (select-frame frame)
    (when (frame-parameter frame 'june)
      ;; notes.org<june> is the tab notes<june>.
      (june--tab (replace-regexp-in-string "\\.org\\(<\\|\\'\\)" "\\1"
                                           (buffer-name buffer))))
    (june--show buffer search)
    (when (and (featurep 'android) (frame-parameter frame 'june))
      (june--android-raise frame))
    (select-frame-set-input-focus frame)
    nil))

(defun june--android-raise (frame)
  "Bring June's FRAME to the front on Android.
Raising a frame does nothing there, and the link's intent brings forward
Emacs's first window instead.  Unmapping FRAME ends its activity, and
mapping it again starts a new one in a task of its own, which Android
puts in front."
  (make-frame-invisible frame t)
  (make-frame-visible frame))

(defun june--forget-frame (frame)
  "Kill the indirect buffers June made when her FRAME closes.
Their text is the file's, so nothing is lost."
  (when (frame-parameter frame 'june)
    (dolist (buffer (buffer-list))
      (when (and (buffer-local-value 'june--indirect buffer)
                 (not (seq-some (lambda (window)
                                  (not (eq (window-frame window) frame)))
                                (get-buffer-window-list buffer nil t))))
        (kill-buffer buffer)))))

(add-hook 'delete-frame-functions #'june--forget-frame)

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
