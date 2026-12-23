------------------------------- MODULE lease -------------------------------
(***************************************************************************)
(* The ledger's lease protocol, small enough that a machine can try every  *)
(* order of events.                                                        *)
(*                                                                         *)
(* WHAT IT SHOWS. Take a few files, two workers and two publishers. Let    *)
(* them crash, stop for longer than their lease and wake up, fail, and     *)
(* overlap, in every possible order, up to a fixed number of troubles.     *)
(* Then nobody who has lost the right to write changes the ledger or       *)
(* now.json. Within one ledger no file is published twice. A published     *)
(* file stays on the page, unless its lake files are damaged. And once     *)
(* things stop going wrong, every file that GDELT lists ends published, or *)
(* marked as missing or unusable. The names of these properties are at the *)
(* end of this file.                                                       *)
(*                                                                         *)
(* WHAT IT CANNOT SHOW. This is a model with small bounds, not the code.   *)
(* It says nothing about a bug in the SQL or the Python, about more files, *)
(* workers or troubles than the bounds allow, or about parts it leaves     *)
(* out: the bytes in the object store (every object has a name made from   *)
(* its content), how long a wait is, which ready file is taken first, the  *)
(* limit of eight files set aside, the hourly files, the day after which a *)
(* file leaves the page, a lost database and its journal, and a PostgreSQL *)
(* that breaks its own promises.                                           *)
(*                                                                         *)
(* WHAT IT TAKES FOR GRANTED. The lock SERIAL: a pass asks whether it is   *)
(* the newest and writes to the ledger in one step. And for the ends of    *)
(* files: GDELT lists the file at some point, things stop going wrong, a   *)
(* process that stops for ever is killed, and publishers do not overlap    *)
(* for ever, which is what the publisher's own lock is for.                *)
(*                                                                         *)
(* TODAY AND PHASE 2. The code has one database and no ledger epoch. The   *)
(* runs called `today` check that. Promoting a standby database, and the   *)
(* epoch that has to protect it, are planned (master plan, section 7) and  *)
(* NOT BUILT. The runs called `promotion` check the plan. The variant      *)
(* `no-epoch-check` is today's code with a promotion added, and it fails.  *)
(*                                                                         *)
(* ../WALKTHROUGH.md, "The model", says which function each action is.     *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS
  Intervals,        \* the files: one per stream and quarter hour
  Workers,          \* processes that take files through tier 1 and repair them
  Publishers,       \* more than one, although the advisory lock allows only one:
                    \*   safety must not depend on that lock
  MaxTrouble,       \* how many things may go wrong in one run, at any moment
  MaxEpoch          \* how often a standby database is promoted: 0 is today

(* The rules that the protocol consists of. Each can be taken away, and    *)
(* then a property below has to fail.                                      *)
CONSTANTS
  TokenCheck,       \* a worker's write names the token of its lease
  EpochCheck,       \* a write and now.json name the ledger's epoch (Phase 2)
  PassCheck,        \* a publisher's write needs the newest pass number
  PointerCheck,     \* now.json is replaced only if it is still the one that was read
  KeepOldRow,       \* listing a file again leaves its row alone
  ListOnlyFreeRows, \* a late listing is filled in only while nobody holds the row
  LeaseEnds,        \* a lease runs out when its holder does nothing
  NumberFirst       \* a pass takes its number before it reads the ledger

VARIABLES
  rows,             \* ingest.interval, one row per file
  top,              \* the highest number in ingest.publish_pass
  epoch,            \* the ledger epoch: raised by a promotion
  standby,          \* what the standby database has received so far
  former,           \* the highest pass number in the database that was replaced
  issued,           \* how many tokens each file ever had: a token never comes back
  pointer,          \* now.json, the one public object that is written over, with the
                    \*   files that a visitor finds through it
  worker,           \* what each worker remembers
  publisher,        \* what each publisher remembers
  trouble,          \* how much may still go wrong
  staleToken,       \* true once a write under an old token changed a row
  staleEpoch,       \* true once a write from an old epoch changed a row
  overtaken         \* true once a pass wrote although a newer one had begun

vars == <<rows, top, epoch, standby, former, issued, pointer, worker, publisher,
          trouble, staleToken, staleEpoch, overtaken>>

-----------------------------------------------------------------------------
(* `token` 0 means that no lease is written in the row. `running` is       *)
(* lease_until > now. `listing` is false for a file that was asked for     *)
(* before GDELT listed it, so its size and MD5 are unknown. `times` counts *)
(* how often the row became `published`.                                   *)
NoRow == [state |-> "absent", listing |-> FALSE, token |-> 0, running |-> FALSE,
          aside |-> FALSE, times |-> 0]

NoWork == [at |-> "idle", on |-> "none", token |-> 0, epoch |-> 0, listing |-> FALSE]

(* `shows` is the files on the page. `late` only watches: published files  *)
(* that are not in `shows` and were repaired after the pass had read the   *)
(* ledger, so the pass could not know that they are back.                  *)
NoPointer == [epoch |-> 0, seq |-> 0, shows |-> {}, late |-> {}]

(* The version of now.json that the store compares before it replaces it.  *)
Version(p) == [epoch |-> p.epoch, seq |-> p.seq]

(* A publisher that rests. Its process belongs to the database of epoch e. *)
Resting(e) == [at |-> "idle", epoch |-> e, seq |-> 0, ready |-> {}, shows |-> {},
               late |-> {}, seen |-> Version(NoPointer)]

Empty == [rows |-> [i \in Intervals |-> NoRow], top |-> 0]

Init ==
  /\ rows = Empty.rows
  /\ top = 0
  /\ epoch = 0
  /\ standby = Empty
  /\ former = 0
  /\ issued = [i \in Intervals |-> 0]
  /\ pointer = NoPointer
  /\ worker = [w \in Workers |-> NoWork]
  /\ publisher = [p \in Publishers |-> Resting(0)]
  /\ trouble = MaxTrouble
  /\ staleToken = FALSE
  /\ staleEpoch = FALSE
  /\ overtaken = FALSE

(* Everything that goes wrong is paid for, so in every run the trouble     *)
(* ends. Before that, it can come at any moment.                           *)
Spend(n) == trouble >= n /\ trouble' = trouble - n

-----------------------------------------------------------------------------
(* The poller.                                                             *)

(* A file is listed, again and again, with its size and MD5 or without.    *)
List(i, known) ==
  LET row == rows[i]
      new == [NoRow EXCEPT !.state = "listed", !.listing = known, !.times = row.times]
      late == /\ row.state = "listed" /\ ~row.listing /\ known
              /\ ListOnlyFreeRows => row.token = 0
  IN  /\ rows' = [rows EXCEPT ![i] =
        IF row.state = "absent" \/ ~KeepOldRow THEN new
        ELSE IF late THEN [row EXCEPT !.listing = TRUE]
        ELSE row]
      /\ UNCHANGED <<top, epoch, standby, former, issued, pointer, worker, publisher,
                     trouble, staleToken, staleEpoch, overtaken>>

-----------------------------------------------------------------------------
(* The workers.                                                            *)

TakeLease(w, i, at) ==
  /\ issued' = [issued EXCEPT ![i] = @ + 1]
  /\ rows' = [rows EXCEPT ![i].token = issued[i] + 1, ![i].running = TRUE]
  /\ worker' = [worker EXCEPT ![w] =
       [at |-> at, on |-> i, token |-> issued[i] + 1, epoch |-> epoch,
        listing |-> rows[i].listing]]
  /\ UNCHANGED <<top, epoch, standby, former, pointer, publisher,
                 staleToken, staleEpoch, overtaken>>

(* Any ready row, not only the newest: more orders than the code has. A    *)
(* lease on a file with no listing can only end in a release, so it counts *)
(* as trouble, except where it clears a dead worker's token.               *)
Lease(w, i) ==
  /\ worker[w].at = "idle"
  /\ rows[i].state \in {"listed", "fetched", "verified"}
  /\ ~rows[i].running
  /\ Spend(IF rows[i].listing \/ rows[i].token # 0 THEN 0 ELSE 1)
  /\ TakeLease(w, i, rows[i].state)

LeaseRepair(w, i) ==
  /\ worker[w].at = "idle"
  /\ rows[i].aside
  /\ ~rows[i].running
  /\ Spend(0)
  /\ TakeLease(w, i, "aside")

(* Five minutes pass. If the holder is alive, it was too slow or it was    *)
(* stopped, and that is trouble. It does not notice.                       *)
LeaseRunsOut(i) ==
  /\ LeaseEnds
  /\ rows[i].running
  /\ Spend(IF \E w \in Workers : worker[w].on = i /\ worker[w].token = rows[i].token
             THEN 1 ELSE 0)
  /\ rows' = [rows EXCEPT ![i].running = FALSE]
  /\ UNCHANGED <<top, epoch, standby, former, issued, pointer, worker, publisher,
                 staleToken, staleEpoch, overtaken>>

(* The `where` of every write that a lease holder makes. It is checked in  *)
(* the same statement as the write, so here it is part of the same step.   *)
(* After a promotion the worst case is assumed: the old holder's write     *)
(* reaches the new database.                                               *)
MayWrite(w) ==
  LET held == worker[w]
      row == rows[held.on]
  IN  /\ TokenCheck => row.token = held.token
      /\ EpochCheck => held.epoch = epoch
      /\ IF held.at = "aside" THEN row.aside ELSE row.state = held.at

Holds(w, at) == worker[w].at = at /\ MayWrite(w)

(* Published file i is no longer aside. A pass that has read the ledger    *)
(* does not learn of it, and neither does the now.json that it writes.     *)
ComesBack(i) ==
  /\ pointer' = [pointer EXCEPT !.late = @ \cup ({i} \ pointer.shows)]
  /\ publisher' = [p \in Publishers |->
       IF publisher[p].at \in {"looked", "read", "checked"}
         THEN [publisher[p] EXCEPT !.late = @ \cup ({i} \ publisher[p].shows)]
         ELSE publisher[p]]

(* Writes `row`. The worker goes on at state `at`, or is done if "idle".   *)
(* The last two lines only watch: they do not know the rules above.        *)
Write(w, row, at) ==
  LET held == worker[w]
  IN  /\ rows' = [rows EXCEPT ![held.on] = row]
      /\ worker' = [worker EXCEPT ![w] = IF at = "idle" THEN NoWork ELSE [held EXCEPT !.at = at]]
      /\ UNCHANGED <<top, epoch, standby, former, issued, overtaken>>
      /\ IF held.at = "aside" /\ ~row.aside /\ row.state = "published"
           THEN ComesBack(held.on)
           ELSE UNCHANGED <<pointer, publisher>>
      /\ staleToken' = (staleToken \/ rows[held.on].token # held.token)
      /\ staleEpoch' = (staleEpoch \/ held.epoch # epoch)

Row(w) == rows[worker[w].on]
Freed(w) == [Row(w) EXCEPT !.token = 0, !.running = FALSE]

(* A step that leaves more to do starts the five minutes again.            *)
ToFetched(w) ==
  /\ Holds(w, "listed") /\ worker[w].listing
  /\ Spend(0)
  /\ Write(w, [Row(w) EXCEPT !.state = "fetched", !.running = TRUE], "fetched")

ToVerified(w) ==
  /\ Holds(w, "fetched")
  /\ Spend(0)
  /\ Write(w, [Row(w) EXCEPT !.state = "verified", !.running = TRUE], "verified")

ToLoaded(w) ==
  /\ Holds(w, "verified")
  /\ Spend(0)
  /\ Write(w, [Freed(w) EXCEPT !.state = "loaded"], "idle")

(* The lake files cannot be made now: loaded, and set aside.               *)
ToAside(w) ==
  /\ Holds(w, "verified")
  /\ Spend(1)
  /\ Write(w, [Freed(w) EXCEPT !.state = "loaded", !.aside = TRUE], "idle")

(* The file is what GDELT published, and it cannot be used.                *)
ToDead(w) ==
  /\ Holds(w, "verified")
  /\ Spend(0)
  /\ Write(w, [Freed(w) EXCEPT !.state = "dead"], "idle")

(* A download failed, or differs from its listing: try again later.        *)
Release(w) ==
  /\ Holds(w, "listed") \/ Holds(w, "fetched")
  /\ Spend(IF worker[w].listing THEN 1 ELSE 0)
  /\ Write(w, [Freed(w) EXCEPT !.state = "listed"], "idle")

(* The same after seven days: give up. The model has no days, so any       *)
(* failure may be the last one.                                            *)
ToGap(w) ==
  /\ Holds(w, "listed")
  /\ Spend(IF worker[w].listing THEN 1 ELSE 0)
  /\ Write(w, [Freed(w) EXCEPT !.state = "gap"], "idle")

(* A repair worked: the file is no longer aside. Its state never changed.  *)
Restore(w) ==
  /\ Holds(w, "aside")
  /\ Spend(0)
  /\ Write(w, [Freed(w) EXCEPT !.aside = FALSE], "idle")

PutOff(w) ==
  /\ Holds(w, "aside")
  /\ Spend(1)
  /\ Write(w, Freed(w), "idle")

(* The write changes 0 rows. The worker stops and asks no questions.       *)
WriteIsRefused(w) ==
  /\ worker[w].at # "idle"
  /\ ~MayWrite(w)
  /\ worker' = [worker EXCEPT ![w] = NoWork]
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, publisher,
                 trouble, staleToken, staleEpoch, overtaken>>

(* The row keeps its token. A new process takes the dead one's place.      *)
WorkerDies(w) ==
  /\ worker[w].at # "idle"
  /\ Spend(1)
  /\ worker' = [worker EXCEPT ![w] = NoWork]
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, publisher,
                 staleToken, staleEpoch, overtaken>>

WorkerStep(w) ==
  \/ \E i \in Intervals : Lease(w, i)
  \/ \E i \in Intervals : LeaseRepair(w, i)
  \/ ToFetched(w)
  \/ ToVerified(w)
  \/ ToLoaded(w)
  \/ ToAside(w)
  \/ ToDead(w)
  \/ Release(w)
  \/ ToGap(w)
  \/ Restore(w)
  \/ PutOff(w)
  \/ WriteIsRefused(w)

-----------------------------------------------------------------------------
(* The publishers. Between any two steps of a pass anything can happen,    *)
(* so a request that is still on its way when its process has died is a    *)
(* publisher that waits at that step.                                      *)

Loaded == {i \in Intervals : rows[i].state = "loaded" /\ ~rows[i].aside}

Published(table) ==
  {i \in Intervals : table[i].state = "published" /\ ~table[i].aside}

Old(p) == publisher[p].epoch # epoch   \* it still runs beside the replaced database

PublisherGoes(p, to) == publisher' = [publisher EXCEPT ![p] = to]
PassEnds(p) == PublisherGoes(p, Resting(publisher[p].epoch))

(* A pass takes the next number of its own database. One with nothing new  *)
(* to publish, beside another one, or beside a replaced database, counts   *)
(* as trouble.                                                             *)
TakeNumber(p) ==
  LET next == IF Old(p) THEN former + 1 ELSE top + 1
  IN  /\ publisher[p].at = IF NumberFirst THEN "idle" ELSE "looked"
      /\ Spend(IF \/ Old(p)
                  \/ Loaded = {}
                  \/ \E q \in Publishers \ {p} : publisher[q].at # "idle"
                 THEN 1 ELSE 0)
      /\ IF Old(p) THEN former' = next /\ top' = top ELSE top' = next /\ former' = former
      /\ PublisherGoes(p, [publisher[p] EXCEPT
           !.at = IF NumberFirst THEN "numbered" ELSE "read", !.seq = next])
      /\ UNCHANGED <<rows, epoch, standby, issued, pointer, worker,
                     staleToken, staleEpoch, overtaken>>

(* Which loaded files are ready depends on their age and on the other      *)
(* stream. Here it may be any of them, but at least one. The now.json of   *)
(* the pass will show these and every file that is published by now. What  *)
(* a replaced database holds is not followed, so its pass shows nothing.   *)
(* Without NumberFirst this step comes before TakeNumber.                  *)
ReadLedger(p) ==
  /\ publisher[p].at = IF NumberFirst THEN "numbered" ELSE "idle"
  /\ \E ready \in (IF Old(p) \/ Loaded = {} THEN {{}} ELSE SUBSET Loaded \ {{}}) :
       PublisherGoes(p, [publisher[p] EXCEPT
         !.at = IF NumberFirst THEN "read" ELSE "looked",
         !.ready = ready,
         !.shows = IF Old(p) THEN {} ELSE ready \cup Published(rows)])
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, worker,
                 trouble, staleToken, staleEpoch, overtaken>>

(* The `where` of every write that a pass makes.                           *)
PassMayWrite(p) ==
  /\ PassCheck => publisher[p].seq = top
  /\ EpochCheck => publisher[p].epoch = epoch

(* Only watches, like the last lines of Write.                             *)
WatchPass(p, changesRows) ==
  /\ overtaken' = (overtaken \/ (~Old(p) /\ publisher[p].seq # top))
  /\ staleEpoch' = (staleEpoch \/ (Old(p) /\ changesRows))

(* The lake files of one interval are damaged. The pass marks it and ends. *)
SetAside(p, i) ==
  /\ publisher[p].at = "read"
  /\ PassMayWrite(p)
  /\ i \in publisher[p].ready \/ rows[i].state = "published"
  /\ rows[i].state \in {"loaded", "published"}
  /\ ~rows[i].aside
  /\ Spend(1)
  /\ rows' = [rows EXCEPT ![i].aside = TRUE]
  /\ PassEnds(p)
  /\ WatchPass(p, TRUE)
  /\ UNCHANGED <<top, epoch, standby, former, issued, pointer, worker, staleToken>>

(* now.json is already the one that this pass wrote.                       *)
IsMine(p) == pointer.epoch = publisher[p].epoch /\ pointer.seq = publisher[p].seq

(* Before it writes now.json, a pass reads it and asks its own database    *)
(* whether it is still the newest.                                         *)
IsBehind(p) ==
  \/ PassCheck /\ publisher[p].seq # (IF Old(p) THEN former ELSE top)
  \/ pointer.seq >= publisher[p].seq /\ ~IsMine(p)
  \/ EpochCheck /\ pointer.epoch > publisher[p].epoch

CheckPointer(p) ==
  /\ publisher[p].at = "read"
  /\ ~IsBehind(p)
  /\ PublisherGoes(p, IF IsMine(p)
                         THEN [publisher[p] EXCEPT !.at = "exposed", !.shows = {}, !.late = {}]
                         ELSE [publisher[p] EXCEPT !.at = "checked", !.seen = Version(pointer)])
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, worker,
                 trouble, staleToken, staleEpoch, overtaken>>

Expose(p) ==
  /\ pointer' = [epoch |-> publisher[p].epoch, seq |-> publisher[p].seq,
                 shows |-> publisher[p].shows, late |-> publisher[p].late]

(* The store replaces now.json if it is still the version that was read.   *)
(* If it is not, the pass looks again.                                     *)
PutPointer(p) ==
  /\ publisher[p].at = "checked"
  /\ IF PointerCheck => Version(pointer) = publisher[p].seen
       THEN /\ Expose(p)
            /\ PublisherGoes(p, [publisher[p] EXCEPT
                 !.at = "exposed", !.shows = {}, !.late = {}, !.seen = Version(NoPointer)])
       ELSE /\ UNCHANGED pointer
            /\ PublisherGoes(p, [publisher[p] EXCEPT !.at = "read", !.seen = Version(NoPointer)])
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, worker,
                 trouble, staleToken, staleEpoch, overtaken>>

(* now.json is replaced, but the answer gets lost, so the pass looks again *)
(* and finds its own.                                                      *)
AnswerIsLost(p) ==
  /\ publisher[p].at = "checked"
  /\ PointerCheck => Version(pointer) = publisher[p].seen
  /\ Spend(1)
  /\ Expose(p)
  /\ PublisherGoes(p, [publisher[p] EXCEPT !.at = "read", !.seen = Version(NoPointer)])
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, worker,
                 staleToken, staleEpoch, overtaken>>

MayPublish(p) ==
  /\ PassMayWrite(p)
  /\ \A i \in publisher[p].ready : rows[i].state = "loaded"

(* All the files of the pass become `published`, or none does.             *)
Publish(p) ==
  /\ publisher[p].at = "exposed"
  /\ MayPublish(p)
  /\ rows' = [i \in Intervals |->
       IF i \in publisher[p].ready
         THEN [rows[i] EXCEPT !.state = "published", !.times = @ + 1]
         ELSE rows[i]]
  /\ PassEnds(p)
  /\ WatchPass(p, publisher[p].ready # {})
  /\ UNCHANGED <<top, epoch, standby, former, issued, pointer, worker, trouble, staleToken>>

PassIsRefused(p) ==
  /\ \/ publisher[p].at = "read" /\ IsBehind(p)
     \/ publisher[p].at = "exposed" /\ ~MayPublish(p)
  /\ PassEnds(p)
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, worker,
                 trouble, staleToken, staleEpoch, overtaken>>

(* Its number is burned. A new process starts, and the role guard lets it  *)
(* start only beside the current database.                                  *)
PublisherDies(p) ==
  /\ publisher[p].at # "idle"
  /\ Spend(1)
  /\ PublisherGoes(p, Resting(epoch))
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, worker,
                 staleToken, staleEpoch, overtaken>>

(* After a promotion the publisher is started beside the new database.     *)
StartOnPromoted(p) ==
  /\ publisher[p].at = "idle"
  /\ Old(p)
  /\ PublisherGoes(p, Resting(epoch))
  /\ UNCHANGED <<rows, top, epoch, standby, former, issued, pointer, worker,
                 trouble, staleToken, staleEpoch, overtaken>>

PublisherStep(p) ==
  \/ TakeNumber(p)
  \/ ReadLedger(p)
  \/ \E i \in Intervals : SetAside(p, i)
  \/ CheckPointer(p)
  \/ PutPointer(p)
  \/ AnswerIsLost(p)
  \/ Publish(p)
  \/ PassIsRefused(p)
  \/ StartOnPromoted(p)

-----------------------------------------------------------------------------
(* Phase 2, not built: a standby database and its promotion.               *)

(* The standby is a true copy of an earlier moment. How far behind it is   *)
(* depends on when this last happened.                                     *)
Replicate ==
  /\ epoch < MaxEpoch
  /\ standby' = [rows |-> rows, top |-> top]
  /\ UNCHANGED <<rows, top, epoch, former, issued, pointer, worker, publisher,
                 trouble, staleToken, staleEpoch, overtaken>>

(* The standby becomes the ledger, with the next epoch, and writes a       *)
(* now.json whose number is above both. What it had not received is lost   *)
(* and listed again. The old workers and publishers are not told.          *)
Promote ==
  LET highest == IF pointer.seq > standby.top THEN pointer.seq ELSE standby.top
  IN  /\ epoch < MaxEpoch
      /\ epoch' = epoch + 1
      /\ rows' = standby.rows
      /\ top' = highest + 1
      /\ pointer' = [epoch |-> epoch + 1, seq |-> highest + 1,
                     shows |-> Published(standby.rows), late |-> {}]
      /\ former' = top
      /\ standby' = Empty
      /\ UNCHANGED <<issued, worker, publisher, trouble, staleToken, staleEpoch, overtaken>>

-----------------------------------------------------------------------------
Next ==
  \/ \E i \in Intervals, known \in BOOLEAN : List(i, known)
  \/ \E i \in Intervals : LeaseRunsOut(i)
  \/ \E w \in Workers : WorkerStep(w)
  \/ \E w \in Workers : WorkerDies(w)
  \/ \E p \in Publishers : PublisherStep(p)
  \/ \E p \in Publishers : PublisherDies(p)
  \/ Replicate
  \/ Promote

Spec == Init /\ [][Next]_vars

(* Fair scheduling: whoever can go on for ever does go on at some point,   *)
(* GDELT lists every file in the end, and a dead worker's lease runs out.  *)
FairSpec ==
  /\ Spec
  /\ \A i \in Intervals : WF_vars(List(i, TRUE))
  /\ \A i \in Intervals : WF_vars(LeaseRunsOut(i))
  /\ \A w \in Workers : WF_vars(WorkerStep(w))
  /\ \A p \in Publishers : WF_vars(PublisherStep(p))

(* Which worker is which does not matter, so TLC may skip mirror images.   *)
Alike == Permutations(Intervals) \cup Permutations(Workers) \cup Permutations(Publishers)

-----------------------------------------------------------------------------
(* THE PROPERTIES                                                          *)

(* A file becomes `published` at most once in the ledger that counts. (A   *)
(* promotion can lose the last moments of the old ledger. The plan accepts *)
(* that what was published in them is published again.)                    *)
NoIntervalIsCommittedTwice == \A i \in Intervals : rows[i].times <= 1

(* Once things stop going wrong, and if GDELT lists the file: every file   *)
(* ends published, or in one of the two endings that say why there is no   *)
(* file, `gap` and `dead`. It stays so. A file that is set aside has not   *)
(* ended: it must come back. In the model the trouble stops because it is  *)
(* paid for from a fixed sum. A file that goes wrong every time never ends.*)
Ended(i) == rows[i].state \in {"published", "gap", "dead"} /\ ~rows[i].aside
NoIntervalIsLost == \A i \in Intervals : <>[]Ended(i)

(* A worker whose lease has passed to another never changes a row.         *)
StaleTokenNeverChangesARow == ~staleToken

(* What the token check is for: whoever holds the current token of a row   *)
(* finds the row as it left it. (A promotion takes the row back to an      *)
(* earlier moment. There the epoch stops the old holder, not the token.)   *)
TheHolderFindsTheRowAsItLeftIt ==
  \A w \in Workers :
    LET held == worker[w]
    IN  (held.at # "idle" /\ held.token = Row(w).token /\ held.epoch = epoch)
          => IF held.at = "aside" THEN Row(w).aside ELSE Row(w).state = held.at

(* Nobody who began under an older epoch ever changes a row.               *)
StaleEpochNeverChangesARow == ~staleEpoch

(* Once a newer pass has begun, an older one changes nothing in the ledger *)
(* and never takes now.json back.                                          *)
OlderPassNeverWritesAfterANewer == ~overtaken
ThePointerNeverGoesBack ==
  [][\/ pointer'.epoch > pointer.epoch
     \/ pointer'.epoch = pointer.epoch /\ pointer'.seq >= pointer.seq]_pointer

(* What a visitor sees: a published file stays on the page. If its lake    *)
(* files turn out to be damaged it is set aside and leaves, and it is back *)
(* with the first page whose pass read the ledger after the repair.        *)
EveryPublishedFileIsShown == Published(rows) \ pointer.late \subseteq pointer.shows

(* A worker checks its download against the listing its lease returned.    *)
ListingNeverChangesUnderALease ==
  \A w \in Workers :
    (worker[w].at # "idle" /\ worker[w].token = Row(w).token)
      => worker[w].listing = Row(w).listing

(* The table's own check constraint, and the shape of every record.        *)
RowsAreWellFormed ==
  /\ \A i \in Intervals :
       /\ rows[i].state \in {"absent", "listed", "fetched", "verified", "loaded",
                             "published", "gap", "dead"}
       /\ rows[i].aside => rows[i].state \in {"loaded", "published"}
       /\ rows[i].running => rows[i].token # 0
       /\ rows[i].token <= issued[i]
  /\ pointer.shows \cup pointer.late \subseteq Intervals
  /\ trouble \in 0..MaxTrouble
  /\ epoch \in 0..MaxEpoch
=============================================================================
