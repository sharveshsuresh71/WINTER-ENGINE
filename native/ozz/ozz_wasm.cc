// C ABI wrapper around ozz-animation's runtime, built to WebAssembly (see scripts/build-ozz.sh).
// JavaScript loads .ozz files produced by gltf2ozz, samples them at a time, and receives
// one column-major 4x4 model-space matrix per joint (16 floats), ready for a skinning palette.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "ozz/animation/runtime/animation.h"
#include "ozz/animation/runtime/blending_job.h"
#include "ozz/animation/runtime/local_to_model_job.h"
#include "ozz/animation/runtime/sampling_job.h"
#include "ozz/animation/runtime/skeleton.h"
#include "ozz/base/io/archive.h"
#include "ozz/base/io/stream.h"
#include "ozz/base/maths/simd_math.h"
#include "ozz/base/maths/soa_transform.h"
#include "ozz/base/memory/unique_ptr.h"
#include "ozz/base/span.h"

#define OZ_EXPORT extern "C" __attribute__((visibility("default")))

namespace {

// Read-only stream over a caller-owned buffer.
class BufferStream : public ozz::io::Stream {
 public:
  BufferStream(const uint8_t* data, size_t size) : data_(data), size_(size) {}
  bool opened() const override { return true; }
  size_t Read(void* buffer, size_t size) override {
    const size_t n = std::min(size, size_ - pos_);
    if (n != size) failed_ = true;  // ozz's archive reader does not report short reads itself.
    std::memcpy(buffer, data_ + pos_, n);
    pos_ += n;
    return n;
  }
  // True when the archive read past the end of the buffer or stopped before consuming all of it.
  bool clean() const { return !failed_ && pos_ == size_; }
  size_t Write(const void*, size_t) override { return 0; }
  int Seek(int offset, Origin origin) override {
    const long base = origin == kSet ? 0 : origin == kEnd ? static_cast<long>(size_) : static_cast<long>(pos_);
    const long target = base + offset;
    if (target < 0 || target > static_cast<long>(size_)) return -1;
    pos_ = static_cast<size_t>(target);
    return 0;
  }
  int Tell() const override { return static_cast<int>(pos_); }
  size_t Size() const override { return size_; }

 private:
  const uint8_t* data_;
  size_t size_;
  size_t pos_ = 0;
  bool failed_ = false;
};

struct Sampler {
  ozz::animation::Skeleton* skeleton;
  ozz::animation::Animation* animation;
  ozz::animation::SamplingJob::Context context;
  std::vector<ozz::math::SoaTransform> locals;
  std::vector<ozz::math::Float4x4> models;
};

}  // namespace

OZ_EXPORT void* oz_alloc(size_t size) { return std::malloc(size ? size : 1); }
OZ_EXPORT void oz_free(void* p) { std::free(p); }

OZ_EXPORT void* oz_skeleton_load(const uint8_t* data, size_t size) {
  BufferStream stream(data, size);
  ozz::io::IArchive archive(&stream);
  if (!archive.TestTag<ozz::animation::Skeleton>()) return nullptr;
  auto* skeleton = new ozz::animation::Skeleton();
  archive >> *skeleton;
  if (!stream.clean()) { delete skeleton; return nullptr; }
  return skeleton;
}

OZ_EXPORT int oz_skeleton_joint_count(void* skeleton) {
  return skeleton ? static_cast<ozz::animation::Skeleton*>(skeleton)->num_joints() : 0;
}

OZ_EXPORT void oz_skeleton_free(void* skeleton) {
  delete static_cast<ozz::animation::Skeleton*>(skeleton);
}

OZ_EXPORT void* oz_animation_load(const uint8_t* data, size_t size) {
  BufferStream stream(data, size);
  ozz::io::IArchive archive(&stream);
  if (!archive.TestTag<ozz::animation::Animation>()) return nullptr;
  auto* animation = new ozz::animation::Animation();
  archive >> *animation;
  if (!stream.clean()) { delete animation; return nullptr; }
  return animation;
}

OZ_EXPORT float oz_animation_duration(void* animation) {
  return animation ? static_cast<ozz::animation::Animation*>(animation)->duration() : 0.f;
}

OZ_EXPORT void oz_animation_free(void* animation) {
  delete static_cast<ozz::animation::Animation*>(animation);
}

// A sampler binds one skeleton and one animation and owns the scratch buffers needed to sample.
OZ_EXPORT void* oz_sampler_create(void* skeleton, void* animation) {
  if (!skeleton || !animation) return nullptr;
  auto* s = static_cast<ozz::animation::Skeleton*>(skeleton);
  auto* a = static_cast<ozz::animation::Animation*>(animation);
  auto* sampler = new Sampler{s, a, ozz::animation::SamplingJob::Context(a->num_tracks()), {}, {}};
  sampler->locals.resize(s->num_soa_joints());
  sampler->models.resize(s->num_joints());
  return sampler;
}

OZ_EXPORT void oz_sampler_free(void* sampler) { delete static_cast<Sampler*>(sampler); }

// Samples the clip at `time` seconds (wrapped to the clip length) into `out`,
// which must hold joint_count * 16 floats. Returns 1 on success, 0 on failure.
OZ_EXPORT int oz_sampler_sample(void* handle, float time, float* out) {
  auto* sampler = static_cast<Sampler*>(handle);
  if (!sampler || !out) return 0;
  const float duration = sampler->animation->duration();
  float ratio = 0.f;
  if (duration > 0.f) {
    float wrapped = std::fmod(time, duration);
    if (wrapped < 0.f) wrapped += duration;
    ratio = wrapped / duration;
  }

  ozz::animation::SamplingJob sample;
  sample.animation = sampler->animation;
  sample.context = &sampler->context;
  sample.ratio = ratio;
  sample.output = ozz::make_span(sampler->locals);
  if (!sample.Run()) return 0;

  ozz::animation::LocalToModelJob to_model;
  to_model.skeleton = sampler->skeleton;
  to_model.input = ozz::make_span(sampler->locals);
  to_model.output = ozz::make_span(sampler->models);
  if (!to_model.Run()) return 0;

  for (size_t j = 0; j < sampler->models.size(); ++j) {
    for (int c = 0; c < 4; ++c) {
      ozz::math::StorePtrU(sampler->models[j].cols[c], out + j * 16 + c * 4);
    }
  }
  return 1;
}

// Blends several sampled clips into one pose. Each sampler is sampled at its own time, the
// poses are mixed with the given weights (normalised by ozz), and the result is converted to
// model space. `samplers`, `times` and `weights` each hold `count` entries; all samplers must
// share `skeleton`. `out` must hold joint_count * 16 floats. Returns 1 on success, 0 on failure.
OZ_EXPORT int oz_blend(void* skeleton_handle, void* const* samplers, const float* times,
                       const float* weights, int count, float* out) {
  auto* skeleton = static_cast<ozz::animation::Skeleton*>(skeleton_handle);
  if (!skeleton || !samplers || !times || !weights || !out || count <= 0) return 0;

  // Each layer samples into its own buffer: the same sampler may appear in several layers.
  std::vector<ozz::animation::BlendingJob::Layer> layers(static_cast<size_t>(count));
  std::vector<std::vector<ozz::math::SoaTransform>> poses(
      static_cast<size_t>(count), std::vector<ozz::math::SoaTransform>(skeleton->num_soa_joints()));
  for (int i = 0; i < count; ++i) {
    auto* s = static_cast<Sampler*>(samplers[i]);
    if (!s || s->skeleton != skeleton) return 0;

    const float duration = s->animation->duration();
    float ratio = 0.f;
    if (duration > 0.f) {
      float wrapped = std::fmod(times[i], duration);
      if (wrapped < 0.f) wrapped += duration;
      ratio = wrapped / duration;
    }
    ozz::animation::SamplingJob sample;
    sample.animation = s->animation;
    sample.context = &s->context;
    sample.ratio = ratio;
    sample.output = ozz::make_span(poses[static_cast<size_t>(i)]);
    if (!sample.Run()) return 0;

    layers[static_cast<size_t>(i)].transform = ozz::make_span(poses[static_cast<size_t>(i)]);
    layers[static_cast<size_t>(i)].weight = weights[i];
  }

  std::vector<ozz::math::SoaTransform> blended(skeleton->num_soa_joints());
  ozz::animation::BlendingJob blend;
  blend.rest_pose = skeleton->joint_rest_poses();
  blend.layers = ozz::make_span(layers);
  blend.output = ozz::make_span(blended);
  if (!blend.Run()) return 0;

  std::vector<ozz::math::Float4x4> models(skeleton->num_joints());
  ozz::animation::LocalToModelJob to_model;
  to_model.skeleton = skeleton;
  to_model.input = ozz::make_span(blended);
  to_model.output = ozz::make_span(models);
  if (!to_model.Run()) return 0;

  for (size_t j = 0; j < models.size(); ++j) {
    for (int c = 0; c < 4; ++c) {
      ozz::math::StorePtrU(models[j].cols[c], out + j * 16 + c * 4);
    }
  }
  return 1;
}
