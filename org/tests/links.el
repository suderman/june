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
            (june-open "~/org/june-link-test.org")
            (should (equal opened (expand-file-name "~/org/june-link-test.org")))
            (june-open "~/outside-org.org")
            (should (equal opened "/ssh:june-test-host:~/outside-org.org"))))))))

(ert-deftest june-links-android-keeps-org-local-and-uses-tramp ()
  (test-with-june-org
    (let ((featurep (symbol-function 'featurep))
          (june-host "june-test-host"))
      (test-with-june-visits opened
        (cl-letf (((symbol-function 'featurep)
                   (lambda (feature &optional subfeature)
                     (or (eq feature 'android) (funcall featurep feature subfeature))))
                  ((symbol-function 'system-name) (lambda () "android-phone")))
          (june-open "~/org/june-link-test.org")
          (should (equal opened (expand-file-name "~/org/june-link-test.org")))
          (june-open "/tmp/june-link-test.org")
          (should (equal opened "/ssh:june-test-host:/tmp/june-link-test.org"))
          (june-open "~/outside-org.org")
          (should (equal opened "/ssh:june-test-host:~/outside-org.org")))))))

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

;; Raising a frame does nothing on Android, so June's frame is unmapped and mapped again.
(ert-deftest june-links-android-brings-the-frame-forward ()
  (let ((frame (selected-frame)) (featurep (symbol-function 'featurep)) calls)
    (cl-letf (((symbol-function 'featurep)
               (lambda (feature &optional subfeature)
                 (or (eq feature 'android) (funcall featurep feature subfeature))))
              ((symbol-function 'june--tab) #'ignore)
              ((symbol-function 'make-frame-invisible) (lambda (f &rest _) (push (list 'hide f) calls)))
              ((symbol-function 'make-frame-visible) (lambda (f) (push (list 'show f) calls))))
      (unwind-protect
          (test-with-june-project
            (june-open "~/org/project.org" "*First")
            (should-not calls)
            (set-frame-parameter frame 'june t)
            (set-frame-parameter frame 'name "June")
            (let ((june-frame-name "June Emacs"))
              (june-open "~/org/project.org" "*First"))
            (should (equal (nreverse calls) (list (list 'hide frame) (list 'show frame))))
            (should (equal (frame-parameter frame 'name) "June Emacs")))
        (set-frame-parameter frame 'june nil)
        (set-frame-parameter frame 'name nil)))))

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
