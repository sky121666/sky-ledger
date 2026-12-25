// Capacitor 9 ships node-xcode. Its addTarget() always embeds in the first
// target and assumes Debug/Release, so link the actual host and its configs.
export const widgetSource = "LedgerBentoWidget.swift"
export const shareStoreSource = "SharePayloadStore.swift"
export const shareControllerSource = "ShareViewController.swift"
const widgetName = "LedgerWidgets"
const shareName = "LedgerShareExtension"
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
  const mainGroup = groups[root.mainGroup]
  const appGroup = mainGroup.children.map((ref) => groups[id(ref)])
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

  function ensureFileRef(group, name) {
    let source = group.children.find((ref) => unquote(refs[id(ref)]?.path) === name)
    if (!source) {
      source = add("PBXFileReference", name, {
        lastKnownFileType: "sourcecode.swift", path: JSON.stringify(name), sourceTree: '"<group>"',
      })
      group.children.push(source)
    }
    return id(source)
  }

  function ensureGroup(groupPath) {
    const existing = mainGroup.children.map((ref) => groups[id(ref)])
      .find((group) => unquote(group?.path) === groupPath)
    if (existing) return existing
    const ref = add("PBXGroup", groupPath, { children: [], path: groupPath, sourceTree: '"<group>"' })
    mainGroup.children.push(ref)
    return groups[ref.value]
  }

  const sources = phases(hostId, "PBXSourcesBuildPhase")[0]
  if (!sources) throw Error("Missing Capacitor application Sources build phase.")
  const appRefs = new Map()
  for (const name of swiftFiles) {
    const fileRef = ensureFileRef(appGroup, name)
    include(sources, fileRef, "Sources")
    appRefs.set(name, fileRef)
  }

  const shareGroup = ensureGroup(shareName)
  const shareControllerRef = ensureFileRef(shareGroup, shareControllerSource)

  function createExtension(name) {
    const product = add("PBXFileReference", name + ".appex", {
      explicitFileType: '"wrapper.app-extension"', includeInIndex: 0,
      path: name + ".appex", sourceTree: "BUILT_PRODUCTS_DIR",
    })
    groups[root.productRefGroup].children.push(product)
    const list = add("XCConfigurationList", `Build configuration list for PBXNativeTarget "${name}"`, {
      buildConfigurations: [], defaultConfigurationIsVisible: 0,
      defaultConfigurationName: objects.XCConfigurationList[host.buildConfigurationList].defaultConfigurationName ?? "Release",
    })
    const ref = add("PBXNativeTarget", name, {
      buildConfigurationList: list.value, buildConfigurationList_comment: list.comment,
      buildPhases: [], buildRules: [], dependencies: [], name,
      productName: name, productReference: product.value, productReference_comment: product.comment,
      productType: JSON.stringify(extensionType),
    })
    root.targets.push(ref)
    return ref.value
  }

  function configurations(target) {
    const list = objects.XCConfigurationList[target.buildConfigurationList]
    return list.buildConfigurations.map((ref) => objects.XCBuildConfiguration[id(ref)])
  }

  const appConfigs = configurations(host)
  objects.PBXTargetDependency ??= {}
  objects.PBXContainerItemProxy ??= {}
  host.dependencies ??= []
  const attributes = root.attributes.TargetAttributes ??= {}
  for (const key of [hostId]) {
    const target = attributes[key] ??= {}
    const capabilities = target.SystemCapabilities ??= {}
    const appGroups = capabilities["com.apple.ApplicationGroups.iOS"] ??= {}
    appGroups.enabled = 1
  }

  function ensureExtension(name, sourceRefs, matchSourceRef) {
    // Also recognize an extension created by hand using the old README.
    const matches = targetIds.filter((key) =>
      unquote(targets[key].name) === name ||
      (unquote(targets[key].productType) === extensionType && phases(key, "PBXSourcesBuildPhase")
        .some((phase) => phase.files.some((ref) => files[id(ref)]?.fileRef === matchSourceRef))))
    if (matches.length > 1 || (matches.length && unquote(targets[matches[0]].productType) !== extensionType)) {
      throw Error(`Conflicting ${name} targets. Check the existing extension in Xcode.`)
    }
    const extId = matches[0] ?? createExtension(name)
    const ext = targets[extId]
    for (const phase of ["Sources", "Frameworks", "Resources"]) {
      const section = "PBX" + phase + "BuildPhase"
      if (!phases(extId, section).length) project.addBuildPhase([], section, phase, extId)
    }
    const extSources = phases(extId, "PBXSourcesBuildPhase")[0]
    for (const ref of sourceRefs) include(extSources, ref, "Sources")

    if (!host.dependencies.some((ref) => objects.PBXTargetDependency[id(ref)]?.target === extId)) {
      project.addTargetDependency(hostId, [extId])
    }
    const plugins = phases(hostId, "PBXCopyFilesBuildPhase")
      .filter((phase) => Number(phase.dstSubfolderSpec) === 13 && !unquote(phase.dstPath))
    const embed = plugins.find((phase) => phase.files.some((ref) => files[id(ref)]?.fileRef === ext.productReference))
      ?? plugins[0]
      ?? project.addBuildPhase([], "PBXCopyFilesBuildPhase", "Embed App Extensions", hostId, "app_extension").buildPhase
    include(embed, ext.productReference, "Embed App Extensions", { ATTRIBUTES: ["RemoveHeadersOnCopy"] })

    const targetAttr = attributes[extId] ??= {}
    const capabilities = targetAttr.SystemCapabilities ??= {}
    const appGroups = capabilities["com.apple.ApplicationGroups.iOS"] ??= {}
    appGroups.enabled = 1

    const extList = objects.XCConfigurationList[ext.buildConfigurationList]
    for (const { name: configName } of appConfigs) {
      if (!configurations(ext).some((config) => unquote(config.name) === unquote(configName))) {
        extList.buildConfigurations.push(add("XCBuildConfiguration", unquote(configName), { name: configName, buildSettings: {} }))
      }
    }
    return { target: ext, configs: configurations(ext) }
  }

  const widgetResult = ensureExtension(widgetName, [appRefs.get(widgetSource)], appRefs.get(widgetSource))
  const shareResult = ensureExtension(shareName, [appRefs.get(shareStoreSource), shareControllerRef], shareControllerRef)
  return {
    host,
    widget: widgetResult.target,
    share: shareResult.target,
    appConfigs,
    widgetConfigs: widgetResult.configs,
    shareConfigs: shareResult.configs,
    projectConfigs: configurations(root),
  }
}
