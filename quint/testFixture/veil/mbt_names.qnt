// -*- mode: Bluespec; -*-

/// Actions of an instance, named like properties of a JavaScript object, for the metadata of
/// `quint verify --backend veil --mbt`, which names an action as the module declares it. The only
/// shortest execution to `n == 2` takes `constructor` twice.
module counter {
  const Step: int
  var n: int

  action start = n' = 0
  action constructor = {
    nondet toString = Set(Step).oneOf()
    n' = n + toString
  }
  action __proto__ = n' = n + 10
}

module mbt_names {
  import counter(Step = 1) as c

  action init = c::start
  action step = any { c::constructor, c::__proto__ }

  invariant notTwo = c::n != 2
}
