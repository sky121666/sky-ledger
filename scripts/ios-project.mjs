// Capacitor 9 ships node-xcode. Its addTarget() always embeds in the first
// target and assumes Debug/Release, so link the actual host and its configs.
export const widgetSource = "LedgerBentoWidget.swift"
const widgetName = "LedgerWidgets"
const extensionType = "com.apple.product-type.app-extension"

export const unquote = (value) => String(value ?? "").replace(/^"|"$/g, "")
const id = (ref) => ref.value ?? ref

export function configureTargets(project, swiftFiles) {
  const { objects, rootObject } = project.hash.project
  const root = objects.PBXProject[rootObject]
  root.attributes ??= {}
  // node-xcode reads the Capacitor template's 0920 markers as integers.
  for (const key of ["LastSwiftUpdateCheck", "LastUpgradeCheck"]) {
    const value = root.attributes[key]
    if (Number.isInteger(value)) root.attributes[key] = String(value).padStart(4, "0")
  }
  const targets = objects.PBXNativeTarget
  const refs = objects.PBXFileReference
  const files = objects.PBXBuildFile
  const groups = objects.PBXGroup
  const targetIds = root.targets.map(id).filter((key) => targets[key])
  const apps = targetIds.filter((key) => unquote(targets[key].productType) === "com.apple.product-type.application")
  const hostId = apps.length === 1 ? apps[0] : apps.find((key) => unquote(targets[key].name) === "App")
  if (!hostId) throw Error("Cannot identify the Capacitor application target.")
  const host = targets[hostId]
  const appGroup = groups[root.mainGroup].children.map((ref) => groups[id(ref)])
    .find((group) => unquote(group?.path) === "App")
  if (!appGroup) throw Error("Missing Capacitor App source group.")

  function add(section, comment, fields) {
    const value = project.generateUuid()
    objects[section][value] = { isa: section, ...fields }
    objects[section][value + "_comment"] = comment
    return { value, comment }
  }

  function phases(targetId, section) {
    return targets[targetId].buildPhases.map((ref) => objects[section]?.[id(ref)]).filter(Boolean)
  }

  function include(phase, fileRef, label, settings) {
    if (phase.files.some((ref) => files[id(ref)]?.fileRef === fileRef)) return
    const comment = unquote(refs[fileRef].path)
    phase.files.push(add("PBXBuildFile", comment + " in " + label, {
      fileRef, fileRef_comment: comment, ...(settings && { settings }),
    }))
  }

  const sources = phases(hostId, "PBXSourcesBuildPhase")[0]
  if (!sources) throw Error("Missing Capacitor application Sources build phase.")
  let shared
  for (const name of swiftFiles) {
    let source = appGroup.children.find((ref) => unquote(refs[id(ref)]?.path) === name)
    if (!source) {
      source = add("PBXFileReference", name, {
        lastKnownFileType: "sourcecode.swift", path: JSON.stringify(name), sourceTree: '"<group>"',
      })
      appGroup.children.push(source)
    }
    include(sources, id(source), "Sources")
    if (name === widgetSource) shared = id(source)
  }

  function createWidget() {
    const product = add("PBXFileReference", widgetName + ".appex", {
      explicitFileType: '"wrapper.app-extension"', includeInIndex: 0,
      path: widgetName + ".appex", sourceTree: "BUILT_PRODUCTS_DIR",
    })
    groups[root.productRefGroup].children.push(product)
    const list = add("XCConfigurationList", 'Build configuration list for PBXNativeTarget "LedgerWidgets"', {
      buildConfigurations: [], defaultConfigurationIsVisible: 0,
      defaultConfigurationName: objects.XCConfigurationList[host.buildConfigurationList].defaultConfigurationName ?? "Release",
    })
    const ref = add("PBXNativeTarget", widgetName, {
      buildConfigurationList: list.value, buildConfigurationList_comment: list.comment,
      buildPhases: [], buildRules: [], dependencies: [], name: widgetName,
      productName: widgetName, productReference: product.value, productReference_comment: product.comment,
      productType: JSON.stringify(extensionType),
    })
    root.targets.push(ref)
    return ref.value
  }

  // Also recognize an extension created by hand using the old README.
  const matches = targetIds.filter((key) =>
    unquote(targets[key].name) === widgetName ||
    (unquote(targets[key].productType) === extensionType && phases(key, "PBXSourcesBuildPhase")
      .some((phase) => phase.files.some((ref) => files[id(ref)]?.fileRef === shared))))
  if (matches.length > 1 || (matches.length && unquote(targets[matches[0]].productType) !== extensionType)) {
    throw Error("Conflicting LedgerWidgets targets. Check the existing extension in Xcode.")
  }
  const widgetId = matches[0] ?? createWidget()
  const widget = targets[widgetId]
  for (const phase of ["Sources", "Frameworks", "Resources"]) {
    const section = "PBX" + phase + "BuildPhase"
    if (!phases(widgetId, section).length) project.addBuildPhase([], section, phase, widgetId)
  }
  include(phases(widgetId, "PBXSourcesBuildPhase")[0], shared, "Sources")

  objects.PBXTargetDependency ??= {}
  objects.PBXContainerItemProxy ??= {}
  host.dependencies ??= []
  if (!host.dependencies.some((ref) => objects.PBXTargetDependency[id(ref)]?.target === widgetId)) {
    project.addTargetDependency(hostId, [widgetId])
  }
  const plugins = phases(hostId, "PBXCopyFilesBuildPhase")
    .filter((phase) => Number(phase.dstSubfolderSpec) === 13 && !unquote(phase.dstPath))
  const embed = plugins.find((phase) => phase.files.some((ref) => files[id(ref)]?.fileRef === widget.productReference))
    ?? plugins[0]
    ?? project.addBuildPhase([], "PBXCopyFilesBuildPhase", "Embed App Extensions", hostId, "app_extension").buildPhase
  include(embed, widget.productReference, "Embed App Extensions", { ATTRIBUTES: ["RemoveHeadersOnCopy"] })

  const attributes = root.attributes.TargetAttributes ??= {}
  for (const key of [hostId, widgetId]) {
    const target = attributes[key] ??= {}
    const capabilities = target.SystemCapabilities ??= {}
    const groups = capabilities["com.apple.ApplicationGroups.iOS"] ??= {}
    groups.enabled = 1
  }

  function configurations(target) {
    const list = objects.XCConfigurationList[target.buildConfigurationList]
    return list.buildConfigurations.map((ref) => objects.XCBuildConfiguration[id(ref)])
  }
  const appConfigs = configurations(host)
  const widgetList = objects.XCConfigurationList[widget.buildConfigurationList]
  for (const { name } of appConfigs) {
    if (!configurations(widget).some((config) => unquote(config.name) === unquote(name))) {
      widgetList.buildConfigurations.push(add("XCBuildConfiguration", unquote(name), { name, buildSettings: {} }))
    }
  }
  return { host, widget, appConfigs, widgetConfigs: configurations(widget), projectConfigs: configurations(root) }
}
