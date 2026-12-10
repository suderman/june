;;; lookups.el --- What a dispatcher pass reads, and what it may reuse -*- lexical-binding: t; -*-
(require 'ert)
(require 'cl-lib)

(defvar lookup-files nil)
(defvar lookup-parses nil "Files parsed for the dependency index, newest first.")

(defmacro lookup-fixture (&rest body)
  `(let* ((tree (make-temp-file "org-dispatch-lookups-" t))
          (org-dispatch-root (expand-file-name "org/work" tree))
          (org-dispatch-state-dir (expand-file-name "state" tree))
          (lookup-files nil) (lookup-parses nil)
          (map-entries (symbol-function 'org-map-entries)))
     (unwind-protect
         (cl-letf (((symbol-function 'org-dispatch--agenda-files) (lambda (&rest _) lookup-files))
                   ((symbol-function 'org-dispatch--notify) #'ignore)
                   ((symbol-function 'org-dispatch--hc) (lambda (&rest _) (error "Unexpected hc call")))
                   ((symbol-function 'org-map-entries)
                    (lambda (&rest args) (push buffer-file-name lookup-parses) (apply map-entries args))))
           (make-directory org-dispatch-root t)
           ,@body)
       (delete-directory tree t))))

(defun lookup-write (name text &optional archived)
  (let ((file (expand-file-name name org-dispatch-root)))
    (make-directory (file-name-directory file) t)
    (with-temp-file file (insert text))
    (unless archived (cl-pushnew file lookup-files :test #'equal))
    file))

(defun lookup-task (name id state &optional archived)
  (lookup-write name (format "* %s Task %s\n:PROPERTIES:\n:ID: %s\n:END:\n" state id id) archived))

(defun lookup-todo (id)
  (let ((node (gethash id (org-dispatch--dependency-index))))
    (or (plist-get node :todo) (and (plist-get node :duplicate) 'duplicate))))

(defmacro lookup-in-run (&rest body)
  "BODY as inside one `org-dispatch-run'."
  `(let ((org-dispatch--memoize t) (org-dispatch--entries-memo (make-hash-table :test 'equal)))
     ,@body))

(ert-deftest watch-reads-nothing-for-a-stopped-receipt ()
  (lookup-fixture
   (let (lookups)
     (cl-letf (((symbol-function 'org-dispatch--todo-state)
                (lambda (&rest _) (push 'index lookups) nil))
               ((symbol-function 'org-dispatch--agent-status)
                (lambda (&rest _) (push 'status lookups) nil)))
       (dolist (status '("stopped" "stopping"))
         (should-not (org-dispatch--watch (list :id "s" :status status :terminal "t1" :started 0 :nudges 0))))
       (should-not lookups)
       ;; A finished run still checks its worker, but not its task.
       (cl-letf (((symbol-function 'org-dispatch--drop-state) #'ignore))
         (org-dispatch--watch (list :id "f" :status "finished" :terminal "t1" :started 0 :nudges 0)))
       (should (equal lookups '(status)))
       ;; A running one reads its task, which a missing ID leaves waiting.
       (setq lookups nil)
       (org-dispatch--watch (list :id "r" :status "running" :terminal "t1" :started (float-time) :nudges 0))
       (should (memq 'index lookups))
       (should (memq 'status lookups))))))

(ert-deftest a-run-reparses-only-files-that-changed ()
  (lookup-fixture
   (let ((live (lookup-task "one/one.org" "a" "PROG"))
         (archive (lookup-task "one/archive.org" "b" "DONE" t)))
     (lookup-in-run
      (should (equal (lookup-todo "a") "PROG"))
      (should (equal (lookup-todo "b") "DONE"))
      (should (= (length lookup-parses) 2))
      (setq lookup-parses nil)
      (should (equal (lookup-todo "a") "PROG"))
      (should-not lookup-parses)
      ;; A save by the pass itself is read at once.
      (org-dispatch--edit live "a" (lambda () (org-todo "EVAL")))
      (should (equal (lookup-todo "a") "EVAL"))
      (should (equal lookup-parses (list live)))
      ;; A replacement keeping size and modification time, as Syncthing can write, is read too.
      (setq lookup-parses nil)
      (let ((mtime (file-attribute-modification-time (file-attributes archive))))
        (lookup-task "one/archive.org" "b" "HOLD" t)
        (set-file-times archive mtime))
      (should (equal (lookup-todo "b") "HOLD"))
      (should (equal lookup-parses (list archive)))))))

(ert-deftest a-run-keeps-missing-and-duplicate-ids-closed ()
  (lookup-fixture
   (lookup-task "one/one.org" "a" "PROG")
   (lookup-task "one/archive.org" "a" "DONE" t)
   (lookup-in-run
    (should (eq (lookup-todo "a") 'duplicate))
    (should (eq (lookup-todo "a") 'duplicate))
    (should-not (lookup-todo "gone"))
    ;; Dropping the archived copy leaves one record, read fresh.
    (delete-file (expand-file-name "one/archive.org" org-dispatch-root))
    (should (equal (lookup-todo "a") "PROG"))
    ;; A copy appearing in a new archive is a duplicate again.
    (lookup-task "one/archive/2026.org" "a" "DONE" t)
    (should (eq (lookup-todo "a") 'duplicate)))))

(ert-deftest a-task-state-parses-only-files-holding-its-id ()
  (lookup-fixture
   (lookup-task "one/one.org" "a" "PROG")
   (let ((archive (lookup-task "one/archive.org" "b" "DONE" t)))
     (lookup-task "two/two.org" "c" "TODO")
     (should (equal (org-dispatch--todo-state '(:id "b")) "DONE"))
     (should (equal lookup-parses (list archive)))
     (should-not (org-dispatch--todo-state '(:id "gone")))
     (should-not (org-dispatch--todo-state '(:id "B")))
     (should-not (org-dispatch--todo-state '(:status "running")))
     (lookup-task "two/two.org" "café-1" "HOLD")
     (should (equal (org-dispatch--todo-state '(:id "café-1")) "HOLD"))
     ;; A copy in another file, live or archived, is a duplicate: no state.
     (lookup-task "two/archive.org" "b" "DONE" t)
     (should-not (org-dispatch--todo-state '(:id "b")))
     ;; Mentioning the ID elsewhere costs a parse, never a wrong answer.
     (lookup-write "three/three.org" "* TODO Mentions b\n")
     (delete-file (expand-file-name "two/archive.org" org-dispatch-root))
     (should (equal (org-dispatch--todo-state '(:id "b")) "DONE")))))

(ert-deftest archive-lookup-walks-each-directory-once-and-keeps-its-order ()
  (lookup-fixture
   (let ((org-root (file-name-directory (directory-file-name org-dispatch-root))))
     (lookup-task "a/x/x.org" "x" "TODO")
     (lookup-task "a/y/y.org" "y" "TODO")
     (lookup-task "b/b.org" "b" "TODO")
     (dolist (name '("a/x/archive.org" "a/archive.org" "archive.org" "b/archive/2025/old.org"))
       (lookup-write name "* DONE Old\n" t))
     (make-directory (expand-file-name "archive" org-root) t)
     (with-temp-file (expand-file-name "archive/2026.org" org-root) (insert "* DONE Older\n"))
     (let ((walked 0) (in-dir (symbol-function 'file-in-directory-p)))
       (cl-letf (((symbol-function 'file-in-directory-p)
                  (lambda (&rest args) (cl-incf walked) (apply in-dir args))))
         (should (equal (mapcar (lambda (file) (file-relative-name file org-root))
                                (org-dispatch--lookup-files (reverse lookup-files)))
                        '("work/a/x/x.org" "work/a/y/y.org" "work/b/b.org" "work/a/x/archive.org"
                          "work/a/archive.org" "work/archive.org" "archive/2026.org" "work/b/archive/2025/old.org"))))
       ;; Six directories, each checked once: x, a, work, the Org root, y and b.
       (should (= walked 6))))))

(ert-deftest outside-a-run-every-lookup-reads-every-file ()
  (lookup-fixture
   (lookup-task "one/one.org" "a" "PROG")
   (lookup-todo "a")
   (lookup-todo "a")
   (should (= (length lookup-parses) 2))))

(ert-deftest the-agenda-cache-is-rewritten-only-when-its-list-changes ()
  (lookup-fixture
   (let ((cache (expand-file-name "agenda-files" org-dispatch-state-dir)))
     (org-dispatch--write-agenda-cache '("/a.org" "/b.org"))
     (let ((stamp (file-attributes cache)))
       (sleep-for 0.02)
       (org-dispatch--write-agenda-cache '("/a.org" "/b.org"))
       (should (equal (file-attributes cache) stamp)))
     (org-dispatch--write-agenda-cache '("/a.org"))
     (should (equal (with-temp-buffer (insert-file-contents cache) (buffer-string)) "/a.org"))
     (delete-file cache)
     (org-dispatch--write-agenda-cache '("/a.org"))
     (should (file-exists-p cache)))))

(ert-run-tests-batch-and-exit)
