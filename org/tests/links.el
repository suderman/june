;;; links.el --- June's interactive Emacs link integration -*- lexical-binding: t; -*-

(require 'ert)
(require 'cl-lib)
(require 'june-links)
(require 'org-protocol)

(defmacro test-with-june-org (&rest body)
  (declare (indent 0))
  `(let ((home (make-temp-file "june-links-" t))
         (process-environment (copy-sequence process-environment)))
     (unwind-protect
         (progn
           (setenv "HOME" home)
           (make-directory (expand-file-name "org" home))
           ,@body)
       (delete-directory home t))))

;; `june-open' visits files with `find-file-noselect'; these record what it asked for.
(defmacro test-with-june-visits (var &rest body)
  (declare (indent 1))
  `(let (,var)
     (cl-letf (((symbol-function 'find-file-noselect)
                (lambda (file) (setq ,var file) (get-buffer-create " *june-visit*")))
               ((symbol-function 'select-frame-set-input-focus) #'ignore))
       (unwind-protect (progn ,@body)
         (when (get-buffer " *june-visit*") (kill-buffer " *june-visit*"))))))

(ert-deftest june-links-route-files ()
  (test-with-june-org
    (let ((june-host "june-test-host") focused)
      (test-with-june-visits opened
        (cl-letf (((symbol-function 'system-name) (lambda () june-host))
                  ((symbol-function 'select-frame-set-input-focus)
                   (lambda (frame) (setq focused frame))))
          (should-not (june-open "~/org/june-link-test.org"))
          (should (equal opened (expand-file-name "~/org/june-link-test.org")))
          (should (eq focused (selected-frame)))
          (june-open "/tmp/june-link-test.org" "")
          (should (equal opened "/tmp/june-link-test.org"))
          (cl-letf (((symbol-function 'system-name) (lambda () "another-host")))
            (with-temp-file (expand-file-name "~/org/june-link-test.org") (insert "* Synced\n"))
            (june-open "~/org/june-link-test.org")
            (should (equal opened (expand-file-name "~/org/june-link-test.org")))
            (june-open "~/outside-org.org")
            (should (equal opened "/ssh:june-test-host:~/outside-org.org"))))))))

(ert-deftest june-links-open-what-is-here-and-the-rest-over-tramp ()
  (test-with-june-org
    (let ((featurep (symbol-function 'featurep))
          (june-host "june-test-host"))
      (test-with-june-visits opened
        (cl-letf (((symbol-function 'featurep)
                   (lambda (feature &optional subfeature)
                     (or (eq feature 'android) (funcall featurep feature subfeature))))
                  ((symbol-function 'system-name) (lambda () "android-phone")))
          (make-directory (expand-file-name "~/org") t)
          (with-temp-file (expand-file-name "~/org/june-link-test.org") (insert "* Here\n"))
          (with-temp-file (expand-file-name "~/outside-org.org") (insert "* Here too\n"))
          (unwind-protect
              (progn
                ;; Here at that path, under ~/org or not: here.
                (june-open "~/org/june-link-test.org")
                (should (equal opened (expand-file-name "~/org/june-link-test.org")))
                (june-open "~/outside-org.org")
                (should (equal opened (expand-file-name "~/outside-org.org")))
                ;; Not here, even under ~/org (not yet synced): on June's host.
                (june-open "~/org/not-synced-yet.org")
                (should (equal opened "/ssh:june-test-host:~/org/not-synced-yet.org"))
                (june-open "/tmp/june-link-missing-here.org")
                (should (equal opened "/ssh:june-test-host:/tmp/june-link-missing-here.org"))
                ;; On June's host itself, always here.
                (cl-letf (((symbol-function 'system-name) (lambda () "june-test-host")))
                  (june-open "~/org/not-synced-yet.org")
                  (should (equal opened (expand-file-name "~/org/not-synced-yet.org")))))
            (delete-file (expand-file-name "~/org/june-link-test.org"))
            (delete-file (expand-file-name "~/outside-org.org"))))))))

(defconst test-june-project
  "* First\nBody\n* TODO Heading with spaces\n:PROPERTIES:\n:CUSTOM_ID: june-test\n:END:\nNeedle text\n** Scope\nThe outcome.\n*** Detail\nDeep.\n* Last\n")

(defmacro test-with-june-project (&rest body)
  (declare (indent 0))
  `(let ((base (generate-new-buffer "project.org")))
     (unwind-protect
         (progn
           (with-current-buffer base (insert test-june-project) (org-mode))
           (cl-letf (((symbol-function 'find-file-noselect) (lambda (_) base))
                     ((symbol-function 'select-frame-set-input-focus) #'ignore))
             ,@body))
       (when (get-buffer "project.org [June]") (kill-buffer "project.org [June]"))
       (kill-buffer base))))

(ert-deftest june-links-narrow-to-the-heading-in-an-indirect-buffer ()
  (test-with-june-project
    (dolist (search '("*Heading with spaces" "#june-test" "3"))
      (june-open "~/org/project.org" search)
      (should (equal (buffer-name) "project.org [June]"))
      (should (eq (buffer-base-buffer (current-buffer)) base))
      (should (looking-at-p "\\* TODO Heading with spaces"))
      (should (= (point) (point-min)))
      (should (string-match-p "Deep\\.\\s-*\\'" (buffer-substring (point-min) (point-max))))
      (should-not (string-match-p "First\\|Last" (buffer-substring (point-min) (point-max))))
      ;; The entry and its child headings show; the grandchild stays folded.
      (should-not (invisible-p (save-excursion (search-forward "Needle") (match-beginning 0))))
      (should-not (invisible-p (save-excursion (search-forward "** Scope") (match-beginning 0))))
      (should (invisible-p (save-excursion (search-forward "*** Detail") (match-beginning 0))))
      ;; The file itself is not narrowed.
      (with-current-buffer base (should (= (buffer-size) (- (point-max) (point-min))))))
    ;; Another task in the same file reuses the buffer.
    (june-open "~/org/project.org" "*Last")
    (should (equal (buffer-name) "project.org [June]"))
    (should (equal (string-trim (buffer-substring (point-min) (point-max))) "* Last"))))

(ert-deftest june-links-other-searches-show-the-file-itself ()
  (test-with-june-project
    (june-open "~/org/project.org" "7")
    (should (eq (current-buffer) base))
    (should (= (line-number-at-pos) 7))
    (june-open "~/org/project.org" "")
    (should (eq (current-buffer) base))
    (should-not (get-buffer "project.org [June]"))))

(ert-deftest june-links-reuse-one-frame-with-a-tab-per-file ()
  (let ((frame (selected-frame)) made tabs)
    (cl-letf (((symbol-function 'display-graphic-p) (lambda (&rest _) t))
              ((symbol-function 'make-frame)
               (lambda (params)
                 (push params made)
                 (dolist (param params) (set-frame-parameter frame (car param) (cdr param)))
                 frame))
              ((symbol-function 'june--tab) (lambda (name) (push name tabs))))
      (unwind-protect
          (test-with-june-project
            (june-open "~/org/project.org" "*First")
            (june-open "~/org/project.org" "*Last")
            (should (= 1 (length made)))
            (should (equal (alist-get 'name (car made)) "June Emacs"))
            (should (equal tabs '("project" "project"))))
        (set-frame-parameter frame 'june nil)
        (set-frame-parameter frame 'june-fresh nil)))))

;; Raising a frame does nothing on Android and a window started while Emacs
;; answers the link opens behind, so June's frame is made anew a moment later.
(ert-deftest june-links-android-shows-a-new-frame-later ()
  (let ((frame (selected-frame)) (featurep (symbol-function 'featurep))
        june--tabs timers tabs deleted)
    (cl-letf (((symbol-function 'featurep)
               (lambda (feature &optional subfeature)
                 (or (eq feature 'android) (funcall featurep feature subfeature))))
              ((symbol-function 'run-at-time)
               (lambda (delay _repeat fn &rest args)
                 (when (eq fn 'june--android-show) (push (cons delay args) timers))))
              ((symbol-function 'june--frame) (lambda (&optional new) (should new) frame))
              ((symbol-function 'june--tab) (lambda (name) (push name tabs)))
              ((symbol-function 'delete-frame) (lambda (f &rest _) (push f deleted))))
      (unwind-protect
          (test-with-june-project
            (let ((other (generate-new-buffer "other.org")))
              (unwind-protect
                  (progn
                    (june-open "~/org/project.org" "*First")
                    (should (equal timers `((,june-android-delay "project"))))
                    (should june-back-mode)
                    (should (equal (car june--tabs) (cons "project" (get-buffer "project.org [June]"))))
                    (cl-letf (((symbol-function 'find-file-noselect) (lambda (_) other)))
                      (june-open "~/org/other.org" ""))
                    (june-open "~/org/project.org" "*Last")
                    ;; Reopening a file moves its tab last.
                    (should (equal (mapcar #'car june--tabs) '("other" "project")))
                    (set-frame-parameter frame 'june t)
                    (june--android-show "project")
                    (should (equal (reverse tabs) '("other" "project" "project")))
                    (should (eq (current-buffer) (get-buffer "project.org [June]")))
                    (should (looking-at-p "\\* Last"))
                    (should (equal deleted (list frame))))
                (kill-buffer other))))
        (set-frame-parameter frame 'june nil)
        (june-back-mode -1)))))

(ert-deftest june-links-leave-hides-the-frame-or-opens-june ()
  (let ((featurep (symbol-function 'featurep)) android calls)
    (cl-letf (((symbol-function 'featurep)
               (lambda (feature &optional subfeature)
                 (if (eq feature 'android) android (funcall featurep feature subfeature))))
              ((symbol-function 'make-frame-invisible) (lambda (f force) (push (list 'hide f force) calls)))
              ((symbol-function 'android-browse-url) (lambda (url &rest _) (push (list 'url url) calls))))
      (june-leave)
      (setq android t)
      (june-leave)
      (should (equal (nreverse calls) '((hide nil t) (url "june://back")))))))

(ert-deftest june-links-back-goes-to-june-only-in-her-frame ()
  (let ((frame (selected-frame)))
    (unwind-protect
        (progn
          (june-back-mode)
          (should (eq (key-binding [XF86Back]) 'previous-buffer))
          (set-frame-parameter frame 'june t)
          (should (eq (key-binding [XF86Back]) 'june-leave)))
      (set-frame-parameter frame 'june nil)
      (june-back-mode -1))))

(ert-deftest june-links-show-a-hidden-frame-again ()
  (let (shown)
    (cl-letf (((symbol-function 'frame-visible-p) #'ignore)
              ((symbol-function 'make-frame-visible) (lambda (f) (push f shown))))
      (test-with-june-project
        (june-open "~/org/project.org" "*First")
        (should (equal shown (list (selected-frame))))))))

(ert-deftest june-links-terminal-frame-shows-each-file-without-tabs ()
  (test-with-june-org
    (let ((one (expand-file-name "~/org/one.org"))
          (two (expand-file-name "~/org/two.org"))
          (frame (selected-frame))
          (tab-bar-tabs-function #'tab-bar-tabs))
      (with-temp-file one (insert "* Alpha\nbody\n* Beta\n"))
      (with-temp-file two (insert "* Gamma\n"))
      (unwind-protect
          (progn
            (cl-letf (((symbol-function 'june--terminal-frame) (lambda () nil)))
              (should-error (june-open-terminal one "*Alpha") :type 'user-error))
            (cl-letf (((symbol-function 'june--terminal-frame) (lambda () frame)))
              (should-not (june-open-terminal one "*Beta"))
              (should (frame-parameter frame 'june-terminal))
              (should (equal (buffer-name (window-buffer (frame-selected-window frame))) "one.org [June]"))
              (with-current-buffer "one.org [June]"
                (should (buffer-narrowed-p))
                (should (save-excursion (goto-char (point-min)) (looking-at-p "\\* Beta"))))
              (june-open-terminal two)
              (should (equal (buffer-name (window-buffer (frame-selected-window frame))) "two.org"))
              (june-open-terminal one "*Alpha")
              (should (equal (buffer-name (window-buffer (frame-selected-window frame))) "one.org [June]"))
              (should (= (length (tab-bar-tabs)) 1))
              (with-current-buffer "one.org [June]"
                (should (save-excursion (goto-char (point-min)) (looking-at-p "\\* Alpha"))))))
        (set-frame-parameter frame 'june-terminal nil)
        (set-frame-parameter frame 'june-fresh nil)
        (dolist (name '("one.org [June]" "one.org" "two.org"))
          (when (get-buffer name) (kill-buffer name)))
        (while (> (length (tab-bar-tabs)) 1) (tab-bar-close-tab))))))

(ert-deftest june-links-terminal-frame-lists-switches-and-saves-buffers ()
  (test-with-june-org
    (let ((one (expand-file-name "~/org/one.org"))
          (two (expand-file-name "~/org/two.org"))
          (frame (selected-frame))
          (tab-bar-tabs-function #'tab-bar-tabs))
      (with-temp-file one (insert "* Alpha\nbody\n* Beta\n"))
      (with-temp-file two (insert "* Gamma\n"))
      (unwind-protect
          (cl-letf (((symbol-function 'june--terminal-frame) (lambda () frame)))
            (june-open-terminal one "*Beta")
            (june-open-terminal two)
            (let* ((rows (append (json-read-from-string (june-terminal-buffers)) nil))
                   (names (mapcar (lambda (r) (alist-get 'name r)) rows)))
              (should (equal (car names) "two.org"))
              (should (eq (alist-get 'current (car rows)) t))
              (should (member "one.org [June]" names))
              (should (equal (alist-get 'file (car rows)) (abbreviate-file-name two)))
              (should-not (seq-some (lambda (n) (string-prefix-p " " n)) names)))
            ;; Switching shows the buffer in the frame's window.
            (june-terminal-buffers "one.org [June]")
            (should (equal (buffer-name (window-buffer (frame-selected-window frame))) "one.org [June]"))
            (should-error (june-terminal-buffers "no such buffer") :type 'user-error)
            ;; Saving writes the one on show, through its base buffer.
            (with-current-buffer "one.org [June]" (goto-char (point-max)) (insert "x"))
            (let ((row (seq-find (lambda (r) (equal (alist-get 'name r) "one.org [June]"))
                                 (append (json-read-from-string (june-terminal-buffers)) nil))))
              (should (eq (alist-get 'modified row) t)))
            (june-terminal-buffers nil t)
            (should-not (buffer-modified-p (get-buffer "one.org")))
            ;; The toolbar's commands run in the frame's window, by name only.
            (let ((june-terminal-commands '(("previous" june-test-missing previous-buffer))))
              (let ((before (window-buffer (frame-selected-window frame))))
                (should (stringp (june-terminal-command "previous")))
                (should-not (eq (window-buffer (frame-selected-window frame)) before))))
            (should-error (june-terminal-command "kill-emacs") :type 'user-error))
        (set-frame-parameter frame 'june-terminal nil)
        (set-frame-parameter frame 'june-fresh nil)
        (dolist (name '("one.org [June]" "one.org" "two.org"))
          (when (get-buffer name) (with-current-buffer name (set-buffer-modified-p nil)) (kill-buffer name)))
        (while (> (length (tab-bar-tabs)) 1) (tab-bar-close-tab))))))

(ert-deftest june-links-terminal-frame-opens-an-id-at-its-heading ()
  (test-with-june-org
    (let ((one (expand-file-name "~/org/one.org"))
          (frame (selected-frame))
          (tab-bar-tabs-function #'tab-bar-tabs)
          (org-id-locations (make-hash-table :test #'equal))
          (org-id-locations-file (make-temp-file "ids")))
      (with-temp-file one (insert "* Alpha\nbody\n* Beta\n:PROPERTIES:\n:ID: 0b1a82ab-1ca7-5d45-a170-d77c27035337\n:END:\n"))
      (unwind-protect
          (progn
            (org-id-add-location "0b1a82ab-1ca7-5d45-a170-d77c27035337" one)
            (should (equal (june--id-place "0b1a82ab-1ca7-5d45-a170-d77c27035337") (cons (abbreviate-file-name one) "3")))
            (should-error (june--id-place "00000000-0000-0000-0000-000000000000") :type 'user-error)
            (cl-letf (((symbol-function 'june--terminal-frame) (lambda () frame)))
              (june-open-terminal-id "0b1a82ab-1ca7-5d45-a170-d77c27035337")
              (with-current-buffer "one.org [June]"
                (should (buffer-narrowed-p))
                (should (save-excursion (goto-char (point-min)) (looking-at-p "\\* Beta"))))))
        (set-frame-parameter frame 'june-terminal nil)
        (set-frame-parameter frame 'june-fresh nil)
        (delete-file org-id-locations-file)
        (dolist (name '("one.org [June]" "one.org"))
          (when (get-buffer name) (kill-buffer name)))))))

(ert-deftest june-links-terminal-frame-leaves-through-the-terminal ()
  (let ((frame (selected-frame)) sent hidden)
    (unwind-protect
        (cl-letf (((symbol-function 'june--terminal-frame) (lambda () frame))
                  ((symbol-function 'send-string-to-terminal) (lambda (string &rest _) (setq sent string)))
                  ((symbol-function 'make-frame-invisible) (lambda (&rest _) (setq hidden t))))
          (should-not (june-frame-p))
          ;; The Editor tab, with no link: the frame becomes June's and shows what it showed.
          (let ((before (window-buffer (frame-selected-window frame))))
            (should-not (june-open-terminal nil))
            (should (eq (window-buffer (frame-selected-window frame)) before)))
          (should (june-frame-p))
          (june-leave)
          (should (equal sent "\e]6973;leave\a"))
          (should-not hidden))
      (set-frame-parameter frame 'june-terminal nil)
      (set-frame-parameter frame 'june-fresh nil))))

(ert-deftest june-links-terminal-frame-previews-media-through-osc ()
  (let ((frame (selected-frame)) sent)
    (unwind-protect
        (cl-letf (((symbol-function 'send-string-to-terminal)
                   (lambda (string &rest _) (setq sent string))))
          (set-frame-parameter frame 'june-terminal t)
          (should (june-preview-media-p "/tmp/shot.PNG"))
          (should (june-preview-media-p "/tmp/report.pdf"))
          (should-not (june-preview-media-p "/tmp/notes.org"))
          (should (equal (june-preview-sequence "/tmp/my shot.png")
                         "\e]6973;preview;%2Ftmp%2Fmy%20shot.png\a"))
          (should (equal (june-preview-sequence "/ssh:kit:/home/jon/Pictures/a.jpg")
                         "\e]6973;preview;@kit:%2Fhome%2Fjon%2FPictures%2Fa.jpg\a"))
          (june-preview "/tmp/my shot.png")
          (should (equal sent "\e]6973;preview;%2Ftmp%2Fmy%20shot.png\a"))
          (setq sent nil)
          (org-open-file "/tmp/diagram.png")
          (should (equal sent "\e]6973;preview;%2Ftmp%2Fdiagram.png\a")))
      (set-frame-parameter frame 'june-terminal nil))))

(ert-deftest june-links-protocol-decodes-path-and-search ()
  (let (opened)
    (cl-letf (((symbol-function 'june-open)
               (lambda (path &optional search) (setq opened (list path search)))))
      (should-not
       (org-protocol-check-filename-for-protocol
        "org-protocol://june-open?path=~%2Forg%2Fnotes%20%26%20plans.org&search=*Heading%20%26%20detail"
        nil nil))
      (should (equal opened '("~/org/notes & plans.org" "*Heading & detail")))
      (should-not (june-org-protocol '(:path "~/org/plain.org")))
      (should (equal opened '("~/org/plain.org" nil))))))

(ert-deftest june-links-protocol-registration-is-idempotent ()
  (load "june-links" nil t)
  (load "june-links" nil t)
  (should (= 1 (cl-count "june-open" org-protocol-protocol-alist
                         :key #'car :test #'equal)))
  (should (eq (plist-get (cdr (assoc "june-open" org-protocol-protocol-alist))
                         :function)
              'june-org-protocol)))

(ert-deftest june-links-terminal-decodes-the-toolbar-keypad-and-search ()
  (let ((frame (selected-frame)) called)
    (june--terminal-keys frame)
    (should (equal (lookup-key input-decode-map "\e[9001~") [june-keypad]))
    (should (equal (lookup-key input-decode-map "\e[9002~") [june-search]))
    (should (eq (key-binding [june-keypad]) 'june-keypad))
    (should (eq (key-binding [june-search]) 'june-search))
    ;; Jon's toolbar's own keypad first, then Meow's.
    (cl-letf (((symbol-function 'suderman/tool-bar-keypad) (lambda () (interactive) (setq called 'suderman)))
              ((symbol-function 'meow-keypad) (lambda () (interactive) (setq called 'meow))))
      (june-keypad)
      (should (eq called 'suderman)))
    (cl-letf (((symbol-function 'meow-purrsist-isearch) (lambda () (interactive) (setq called 'purrsist))))
      (june-search)
      (should (eq called 'purrsist)))))
