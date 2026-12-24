module simple_test {
  var x: int

  action init = {
    x' = 0
  }

  action step = {
    x' = x + 1
  }

  // Test that returns true (passes)
  run passingTest = {
    1 + 1 == 2
  }

  // Test that returns false
  run failingTest = {
    1 + 1 == 3
  }

  // Test that returns a non-boolean value
  run ignoredTest = {
    1
  }

  // Test that uses assert and fails (fails with QNT508)
  run failingAssertTest = {
    assert(1 + 1 == 3)
  }

  // Test that uses expect and fails on action (fails with QNT508)
  run failingExpectActionTest =
    init.then({
      x' = -1
    }).expect(x >= 0)

  // Test that fails in about half of the samples
  run sometimesFailsTest = {
    nondet value = Set(0, 1).oneOf()
    x' = value
  }.expect(x == 1)

  // Test that reads `x` without initializing it when `readX` is true. Every
  // sample must start from an empty state, so reading `x` fails with QNT502
  // "Variable x not set". If `x` leaked from a previous sample, the read would
  // succeed and the sample would pass.
  run readsUninitializedVarTest = {
    nondet readX = Set(true, false).oneOf()
    if (readX) x' = x else x' = 1
  }
}
