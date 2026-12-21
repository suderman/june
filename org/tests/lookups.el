;;; lookups.el --- What a dispatcher pass reads, and what it may reuse -*- lexical-binding: t; -*-
(require 'ert)
(require 'cl-lib)

(defvar lookup-files nil)
(defvar lookup-parses nil "Files parsed for the dependency index, newest first.")

(defmacro lookup-fixture (&rest body)
  `(let* ((tree (make-temp-file "org-dispatch-lookups-" t))
          (org-dispatch-root (expand-file-name "org" tree))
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
   (let ((live (lookup-task "projects/one/one.org" "a" "WORK"))
         (archive (lookup-task "projects/one/archive.org" "b" "DONE" t)))
     (lookup-in-run
      (should (equal (lookup-todo "a") "WORK"))
      (should (equal (lookup-todo "b") "DONE"))
      (should (= (length lookup-parses) 2))
      (setq lookup-parses nil)
      (should (equal (lookup-todo "a") "WORK"))
      (should-not lookup-parses)
      ;; A save by the pass itself is read at once.
      (org-dispatch--edit live "a" (lambda () (org-todo "LOOK")))
      (should (equal (lookup-todo "a") "LOOK"))
      (should (equal lookup-parses (list live)))
      ;; A replacement keeping size and modification time, as Syncthing can write, is read too.
      (setq lookup-parses nil)
      (let ((mtime (file-attribute-modification-time (file-attributes archive))))
        (lookup-task "projects/one/archive.org" "b" "HOLD" t)
        (set-file-times archive mtime))
      (should (equal (lookup-todo "b") "HOLD"))
      (should (equal lookup-parses (list archive)))))))

(ert-deftest a-run-keeps-missing-and-duplicate-ids-closed ()
  (lookup-fixture
   (lookup-task "projects/one/one.org" "a" "WORK")
   (lookup-task "projects/one/archive.org" "a" "DONE" t)
   (lookup-in-run
    (should (eq (lookup-todo "a") 'duplicate))
    (should (eq (lookup-todo "a") 'duplicate))
    (should-not (lookup-todo "gone"))
    ;; Dropping the archived copy leaves one record, read fresh.
    (delete-file (expand-file-name "projects/one/archive.org" org-dispatch-root))
    (should (equal (lookup-todo "a") "WORK"))
    ;; A copy appearing in a new archive is a duplicate again.
    (lookup-task "projects/one/archive/2026.org" "a" "DONE" t)
    (should (eq (lookup-todo "a") 'duplicate)))))

(ert-deftest a-task-state-parses-only-files-holding-its-id ()
  (lookup-fixture
   (lookup-task "projects/one/one.org" "a" "WORK")
   (let ((archive (lookup-task "projects/one/archive.org" "b" "DONE" t)))
     (lookup-task "projects/two/two.org" "c" "TODO")
     (should (equal (org-dispatch--todo-state '(:id "b")) "DONE"))
     (should (equal lookup-parses (list archive)))
     (should-not (org-dispatch--todo-state '(:id "gone")))
     (should-not (org-dispatch--todo-state '(:id "B")))
     (should-not (org-dispatch--todo-state '(:status "running")))
     (lookup-task "projects/two/two.org" "café-1" "HOLD")
     (should (equal (org-dispatch--todo-state '(:id "café-1")) "HOLD"))
     ;; A copy in another file, live or archived, is a duplicate: no state.
     (lookup-task "projects/two/archive.org" "b" "DONE" t)
     (should-not (org-dispatch--todo-state '(:id "b")))
     ;; Mentioning the ID elsewhere costs a parse, never a wrong answer.
     (lookup-write "projects/three/three.org" "* TODO Mentions b\n")
     (delete-file (expand-file-name "projects/two/archive.org" org-dispatch-root))
     (should (equal (org-dispatch--todo-state '(:id "b")) "DONE")))))

(ert-deftest archive-lookup-walks-each-directory-once-and-keeps-its-order ()
  (lookup-fixture
   (let ((org-root org-dispatch-root))
     (lookup-task "projects/x/x.org" "x" "TODO")
     (lookup-task "projects/y/y.org" "y" "TODO")
     (lookup-task "areas/b.org" "b" "TODO")
     (dolist (name '("projects/x/archive.org" "projects/archive.org" "archive.org" "areas/archive/2025/old.org"))
       (lookup-write name "* DONE Old\n" t))
     (make-directory (expand-file-name "archive" org-root) t)
     (with-temp-file (expand-file-name "archive/2026.org" org-root) (insert "* DONE Older\n"))
     (let ((walked 0) (in-dir (symbol-function 'file-in-directory-p)))
       (cl-letf (((symbol-function 'file-in-directory-p)
                  (lambda (&rest args) (cl-incf walked) (apply in-dir args))))
         (should (equal (mapcar (lambda (file) (file-relative-name file org-root))
                                (org-dispatch--lookup-files (reverse lookup-files)))
                        '("projects/x/x.org" "projects/y/y.org" "areas/b.org" "projects/x/archive.org"
                          "projects/archive.org" "archive.org" "archive/2026.org" "areas/archive/2025/old.org"))))
       ;; Five directories, each checked once: x, projects, the Org root, y and areas.
       (should (= walked 5))))))

(ert-deftest a-run-sees-a-symlinked-archive-whose-target-was-replaced ()
  (lookup-fixture
   (let* ((target (expand-file-name "elsewhere/kept.org" org-dispatch-root))
          (link (expand-file-name "projects/one/archive.org" org-dispatch-root))
          (next (concat target ".new")))
     (lookup-task "projects/one/one.org" "a" "AUTO")
     (make-directory (file-name-directory target) t)
     (with-temp-file target (insert "* DONE Task b\n:PROPERTIES:\n:ID: b\n:END:\n"))
     (make-symbolic-link target link)
     (lookup-in-run
      (should (equal (lookup-todo "b") "DONE"))
      (should (equal (org-dispatch--todo-state '(:id "b")) "DONE"))
      ;; Same size and modification time, and the link itself untouched.
      (with-temp-file next (insert "* HOLD Task b\n:PROPERTIES:\n:ID: b\n:END:\n"))
      (set-file-times next (file-attribute-modification-time (file-attributes target)))
      (rename-file next target t)
      (should (equal (lookup-todo "b") "HOLD"))
      (should (equal (org-dispatch--todo-state '(:id "b")) "HOLD"))
      (should (eq (plist-get (org-dispatch--dependencies '(:id "a" :depends ("id:b"))) :kind) 'blocked))))))

(ert-deftest a-duplicate-written-during-a-lookup-is-seen-in-a-file-read-later ()
  (lookup-fixture
   (let ((live (lookup-task "projects/one/one.org" "dup-41f3" "DONE"))
         (archive (lookup-task "projects/one/archive.org" "other" "DONE" t))
         (org (symbol-function 'org-mode)))
     ;; Once the live copy has been read, a synced archive gains a second copy.
     (cl-letf (((symbol-function 'org-mode)
                (lambda (&rest args)
                  (when (equal buffer-file-name live)
                    (with-temp-file archive (insert "* DONE Copy\n:PROPERTIES:\n:ID: dup-41f3\n:END:\n")))
                  (apply org args))))
       (lookup-in-run
        (should-not (org-dispatch--todo-state '(:id "dup-41f3"))))))))

(ert-deftest an-id-built-with-id-plus-is-found-and-kept-unique ()
  (lookup-fixture
   (lookup-write "projects/one/one.org" "* WORK Built\n:PROPERTIES:\n:ID: part-one\n:ID+: part-two\n:END:\n")
   (lookup-task "projects/two/two.org" "other" "TODO")
   (lookup-in-run
    (should (equal (org-dispatch--todo-state '(:id "part-one part-two")) "WORK"))
    ;; A literal copy of the built ID elsewhere makes it a duplicate.
    (lookup-write "projects/two/two.org" "* DONE Copy\n:PROPERTIES:\n:ID: part-one part-two\n:END:\n")
    (should-not (org-dispatch--todo-state '(:id "part-one part-two")))
    ;; Property names ignore case.
    (lookup-write "projects/two/two.org" "* TODO Other\n")
    (lookup-write "projects/one/one.org" "* LOOK Built\n:PROPERTIES:\n:id: part-one\n:id+: part-two\n:END:\n")
    (should (equal (org-dispatch--todo-state '(:id "part-one part-two")) "LOOK")))))

(ert-deftest a-launch-rechecks-dependencies-from-fresh-reads ()
  (lookup-fixture
   (let ((live (lookup-write "projects/one/one.org" "* AUTO Task\n:PROPERTIES:\n:ID: t\n:HOST: kit\n:DEPENDS: id:p\n:END:\n"))
         (prereq (lookup-task "projects/one/archive.org" "p" "DONE" t))
         reached)
     ;; Even if every file's stamp missed a change, the launch reads the files again.
     (cl-letf (((symbol-function 'org-dispatch--busy-workers)
                (lambda (&rest _) (setq reached t) '("stop-here")))
               ((symbol-function 'org-dispatch--file-stamp) (lambda (&rest _) '(same))))
       (lookup-in-run
        (let ((task (org-dispatch--edit live "t" #'org-dispatch--task)))
          (should (eq (plist-get (org-dispatch--dependencies task) :kind) 'ready))
          (lookup-task (file-relative-name prereq org-dispatch-root) "p" "HOLD" t)
          (org-dispatch--launch task)
          (should-not reached)))))))

(ert-deftest the-agenda-cache-is-rewritten-as-utf-8-bytes ()
  (lookup-fixture
   (let ((cache (expand-file-name "agenda-files" org-dispatch-state-dir)))
     (make-directory org-dispatch-state-dir t)
     (let ((coding-system-for-write 'utf-16le-with-signature))
       (with-temp-file cache (insert "/tmp/café.org")))
     (org-dispatch--write-agenda-cache '("/tmp/café.org"))
     (should (equal (with-temp-buffer (set-buffer-multibyte nil) (insert-file-contents-literally cache) (buffer-string))
                    (encode-coding-string "/tmp/café.org" 'utf-8-unix))))))

(ert-deftest outside-a-run-every-lookup-reads-every-file ()
  (lookup-fixture
   (lookup-task "projects/one/one.org" "a" "WORK")
   (lookup-todo "a")
   (lookup-todo "a")
   (should (= (length lookup-parses) 2))))

(ert-deftest the-agenda-cache-is-rewritten-only-when-its-list-changes ()
  (lookup-fixture
   (let ((cache (expand-file-name "agenda-files" org-dispatch-state-dir)))
     (org-dispatch--write-agenda-cache '("/a.org" "/b.org"))
     ;; What a rewrite would change: the modification time and the inode. Not every attribute, since reading the
     ;; list to compare it moves the access time where the file system records reads (as CI's does).
     (let* ((written (lambda (a) (list (file-attribute-modification-time a) (file-attribute-inode-number a))))
            (stamp (funcall written (file-attributes cache))))
       (sleep-for 0.02)
       (org-dispatch--write-agenda-cache '("/a.org" "/b.org"))
       (should (equal (funcall written (file-attributes cache)) stamp)))
     (org-dispatch--write-agenda-cache '("/a.org"))
     (should (equal (with-temp-buffer (insert-file-contents cache) (buffer-string)) "/a.org"))
     (delete-file cache)
     (org-dispatch--write-agenda-cache '("/a.org"))
     (should (file-exists-p cache)))))

(ert-run-tests-batch-and-exit)
