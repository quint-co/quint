// -*- mode: Bluespec; -*-

/// An airlock between a pressurised cabin and the vacuum outside.
/// The crew may press any button at any time. The controller carries a command out or refuses it.
module airlock {
  type Door = Closed | Open
  type Chamber = Cabin | Vacuum
  type Outcome = Accepted | Refused

  /// Whether the controller enforces the interlock. The design does.
  /// `airlockNoInterlock` switches it off to show that the rules below can fail.
  const Interlock: bool

  /// The door between the cabin and the chamber.
  var inner: Door
  /// The door between the chamber and the outside.
  var outer: Door
  /// The pressure in the chamber.
  var chamber: Chamber
  /// What the controller answered to the last command.
  var last: Outcome

  action init = all { inner' = Closed, outer' = Closed, chamber' = Cabin, last' = Accepted }

  // A refused command changes nothing but the answer.
  action refuse = all { inner' = inner, outer' = outer, chamber' = chamber, last' = Refused }

  /// The crew asks for the inner door to open. Allowed while the outer door is closed and the chamber is pressurised.
  action openInner =
    if (inner == Closed and (not(Interlock) or (outer == Closed and chamber == Cabin)))
      all { inner' = Open, outer' = outer, chamber' = chamber, last' = Accepted }
    else refuse

  /// The crew closes the inner door.
  action closeInner =
    if (inner == Open)
      all { inner' = Closed, outer' = outer, chamber' = chamber, last' = Accepted }
    else refuse

  /// The crew asks for the outer door to open. Allowed while the inner door is closed and the chamber is evacuated.
  action openOuter =
    if (outer == Closed and (not(Interlock) or (inner == Closed and chamber == Vacuum)))
      all { outer' = Open, inner' = inner, chamber' = chamber, last' = Accepted }
    else refuse

  /// The crew closes the outer door.
  action closeOuter =
    if (outer == Open)
      all { outer' = Closed, inner' = inner, chamber' = chamber, last' = Accepted }
    else refuse

  /// The pump evacuates the chamber. It runs only while both doors are closed.
  action vent =
    if (inner == Closed and outer == Closed and chamber == Cabin)
      all { chamber' = Vacuum, inner' = inner, outer' = outer, last' = Accepted }
    else refuse

  /// The pump fills the chamber with cabin air. It runs only while both doors are closed.
  action fill =
    if (inner == Closed and outer == Closed and chamber == Vacuum)
      all { chamber' = Cabin, inner' = inner, outer' = outer, last' = Accepted }
    else refuse

  action step = any { openInner, closeInner, openOuter, closeOuter, vent, fill }

  /// The two doors are never open together.
  invariant neverBothOpen = not(inner == Open and outer == Open)

  /// The outer door is open only while the chamber is evacuated.
  invariant outerOpenOnlyInVacuum = outer == Open implies chamber == Vacuum

  /// The inner door is open only while the chamber is pressurised.
  invariant innerOpenOnlyAtCabinPressure = inner == Open implies chamber == Cabin

  /// The crew can get outside: the rules do not hold merely because nothing ever opens.
  observation outerDoorOpens = outer == Open

  /// The controller does refuse commands.
  observation aCommandIsRefused = last == Refused
}

/// The design as built.
module airlockDesign {
  import airlock(Interlock = true).*
}

/// A broken variant without the interlock. Every rule of the design must fail here.
module airlockNoInterlock {
  import airlock(Interlock = false).*
}
